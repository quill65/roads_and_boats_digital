/**
 * Roads & Boats - Full-Stack Express Server with Server-Authoritative State & SSE
 */

import express, { Request, Response } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  addLog,
  advancePhase,
  canBuildFactory,
  canBuildRoad,
  canBuildWonder,
  canDeleteMatch,
  canDropGoods,
  canMoveTransporter,
  canPickupGoods,
  canRenameMatch,
  canReplenishMine,
  canResearchTech,
  createInitialGame,
  createSoloBookmark,
  deleteSoloBookmark,
  executeBuildFactory,
  executeBuildRoad,
  executeBuildWonder,
  executeDropGoods,
  executeMoveTransporter,
  executePickupGoods,
  executeReplenishMine,
  executeResearchTech,
  findExistingPlayer,
  generateGameCode,
  getBotProfile,
  DEFAULT_BOT_PROFILE_ID,
  isElevatedPrivilegedPlayer,
  isHexGameCode,
  isSolitaireMap,
  isSoloGameState,
  reconnectSoloPlayer,
  redoMove,
  renameSoloBookmark,
  resignPlayer,
  restoreSoloBookmark,
  revertToHistoryIndex,
  runBotTurn,
  sanitizeUniquePlayers,
  shouldUpgradeSoloServerState,
  undoMove,
} from './src/game/engine';
import {
  createPlayerMapNote,
  deleteAllMapNotesForGame,
  deletePlayerMapNote,
  listPlayerMapNotes,
  MapNotesDatabase,
  normalizeMapNoteColor,
  resolveAuthorizedNoteOwner,
  updatePlayerMapNote,
} from './src/game/mapNotes';
import { GameAction, GameState, MapNote } from './src/game/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveServerPort(): number {
  const portFlagIndex = process.argv.findIndex(
    arg => arg === '--port' || arg.startsWith('--port=')
  );
  if (portFlagIndex !== -1) {
    const arg = process.argv[portFlagIndex];
    const raw = arg.includes('=') ? arg.split('=')[1] : process.argv[portFlagIndex + 1];
    const parsed = raw ? parseInt(raw, 10) : NaN;
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  if (process.env.NODE_ENV !== 'production') {
    const devPort = process.env.DEFAULT_APP_PORT ? parseInt(process.env.DEFAULT_APP_PORT, 10) : NaN;
    if (!Number.isNaN(devPort) && devPort > 0) return devPort;
    return 3000;
  }
  if (process.env.PORT) {
    const parsed = parseInt(process.env.PORT, 10);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return 3000;
}

const app = express();
const server = http.createServer(app);
const PORT = resolveServerPort();

app.use(express.json({ limit: '10mb' }));

// In-memory games storage + disk persistence
const games: Map<string, GameState> = new Map();
// Private per-player map notes storage (strictly separated from shared GameState / SSE)
const mapNotesDb: MapNotesDatabase = {};
// SSE listener connections per game: gameId -> Set of Response objects
const sseClients: Map<string, Set<Response>> = new Map();

const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'roads_and_boats_db.json');
const MAP_NOTES_FILE = path.join(DATA_DIR, 'map_notes.json');
const DRIVE_RULES_DIR = path.join(DATA_DIR, 'drive_imported_rules');
const DRIVE_RULES_INDEX = path.join(DRIVE_RULES_DIR, '_index.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DRIVE_RULES_DIR)) {
    fs.mkdirSync(DRIVE_RULES_DIR, { recursive: true });
  }
}

function allocateUniqueGameCode(): string {
  let code = generateGameCode();
  while (games.has(code)) {
    code = generateGameCode();
  }
  return code;
}

function findGameByCode(idOrCode: string): GameState | undefined {
  const trimmed = (idOrCode || '').trim();
  if (!trimmed) return undefined;
  return games.get(trimmed) || games.get(trimmed.toUpperCase());
}

function loadPersistedGames() {
  try {
    ensureDataDir();
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const data: Record<string, GameState> = JSON.parse(raw);
      let migrated = false;
      Object.values(data).forEach(g => {
        if (!isHexGameCode(g.id)) {
          g.id = allocateUniqueGameCode();
          migrated = true;
        } else if (g.id !== g.id.toUpperCase()) {
          g.id = g.id.toUpperCase();
          migrated = true;
        }
        if (isSoloGameState(g)) {
          reconnectSoloPlayer(g);
        } else {
          sanitizeUniquePlayers(g);
        }
        games.set(g.id, g);
      });
      if (migrated) {
        persistGames();
      }
      console.log(`Loaded ${games.size} persisted games from disk.`);
    }
  } catch (err) {
    console.error('Failed to load persisted games:', err);
  }
}

function persistGames() {
  try {
    ensureDataDir();
    const data: Record<string, GameState> = {};
    games.forEach((g, id) => {
      data[id] = g;
    });
    fs.writeFileSync(DB_FILE, JSON.stringify(data), 'utf-8');
  } catch (err) {
    console.error('Failed to persist games to disk:', err);
  }
}

function sanitizeGameForClient(game: GameState): GameState {
  return {
    ...game,
    history: (game.history || []).map(entry => ({
      ...entry,
      snapshot: '',
    })),
    redoStack: (game.redoStack || []).map(entry => ({
      ...entry,
      snapshot: '',
    })),
    bookmarks: game.bookmarks
      ? game.bookmarks.map(bm => ({
          ...bm,
          snapshot: '',
        }))
      : undefined,
  };
}

function sanitizeGameForBackup(game: GameState): GameState {
  return {
    ...game,
    history: [],
    redoStack: [],
    bookmarks: game.bookmarks ? game.bookmarks.map(bm => ({ ...bm })) : undefined,
  };
}

function hasUnsafeObjectKey(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasUnsafeObjectKey);
  const protoKeys = Object.keys(value);
  if (
    protoKeys.includes('__proto__') ||
    protoKeys.includes('constructor') ||
    protoKeys.includes('prototype')
  ) {
    return true;
  }
  return Object.values(value).some(hasUnsafeObjectKey);
}

function isValidRestorableGame(candidate: any): candidate is GameState {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  if (typeof candidate.id !== 'string' || !candidate.id.trim() || candidate.id.trim().length > 64) {
    return false;
  }
  if (typeof candidate.mapName !== 'string' || !candidate.mapName.trim()) return false;
  if (!Array.isArray(candidate.players) || candidate.players.length === 0 || candidate.players.length > 4) {
    return false;
  }
  if (!candidate.hexes || typeof candidate.hexes !== 'object') return false;
  if (!candidate.edges || typeof candidate.edges !== 'object') return false;
  if (!candidate.transporters || typeof candidate.transporters !== 'object') return false;
  if (!Array.isArray(candidate.wonder)) return false;
  if (typeof candidate.round !== 'number' || !Number.isFinite(candidate.round) || candidate.round < 1) {
    return false;
  }
  if (hasUnsafeObjectKey(candidate)) return false;
  return true;
}

function loadPersistedMapNotes() {
  try {
    ensureDataDir();
    if (fs.existsSync(MAP_NOTES_FILE)) {
      const raw = fs.readFileSync(MAP_NOTES_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as MapNotesDatabase;
      Object.entries(parsed || {}).forEach(([gameId, byOwner]) => {
        if (byOwner && typeof byOwner === 'object') {
          mapNotesDb[gameId] = byOwner;
        }
      });
    }
  } catch (err) {
    console.error('Failed to load persisted map notes:', err);
  }
}

function persistMapNotes() {
  try {
    ensureDataDir();
    fs.writeFileSync(MAP_NOTES_FILE, JSON.stringify(mapNotesDb, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist map notes to disk:', err);
  }
}

function broadcastGameState(gameId: string) {
  const game = games.get(gameId);
  if (!game) return;
  const clients = sseClients.get(gameId);
  if (clients && clients.size > 0) {
    const payload = `data: ${JSON.stringify(sanitizeGameForClient(game))}\n\n`;
    clients.forEach(client => {
      if (client.writableEnded || client.destroyed) {
        clients.delete(client);
        return;
      }
      try {
        client.write(payload);
      } catch {
        clients.delete(client);
      }
    });
  }
}

function removeGameAndNotify(gameId: string, reason: string): boolean {
  const existed = games.delete(gameId);
  if (!existed) return false;
  persistGames();
  if (deleteAllMapNotesForGame(mapNotesDb, gameId)) {
    persistMapNotes();
  }
  const clients = sseClients.get(gameId);
  if (clients && clients.size > 0) {
    const payload = `data: ${JSON.stringify({ deleted: true, gameId, reason })}\n\n`;
    clients.forEach(client => {
      if (client.writableEnded || client.destroyed) return;
      try {
        client.write(payload);
        client.end();
      } catch {
        // client already disconnected
      }
    });
    sseClients.delete(gameId);
  }
  return true;
}

// REST API Endpoints

// 1. List active games
app.get('/api/games', (_req: Request, res: Response) => {
  const list = Array.from(games.values()).map(g => {
    const isSolo = isSoloGameState(g);
    const visiblePlayers = isSolo ? g.players.slice(0, 1) : g.players;
    const starterPlayer = g.players.find(p => p.isHost) || g.players[0];
    return {
      id: g.id,
      name: g.name,
      mapName: g.mapName,
      status: g.status,
      round: g.round,
      phase: g.phase,
      playerCount: visiblePlayers.length,
      activePlayerCount: visiblePlayers.filter(p => !p.resigned).length,
      isSolitaire: isSolo,
      bookmarkCount: isSolo ? g.bookmarks?.length || 0 : 0,
      scenarioId: g.scenarioId,
      creatorClientId: g.creatorClientId,
      creatorPlayerId: g.creatorPlayerId || starterPlayer?.id,
      hostName: starterPlayer?.name,
      players: visiblePlayers.map(p => ({
        id: p.id,
        name: p.name,
        color: p.color,
        isAI: p.isAI,
        isHost: p.isHost,
        resigned: Boolean(p.resigned),
      })),
      updatedAt: g.updatedAt,
    };
  });
  res.json({ games: list });
});

// 2. Create a new game
app.post('/api/games', (req: Request, res: Response) => {
  const {
    name,
    mapName = 'river_valley',
    hostName = 'Host Sovereign',
    fillWithBots = false,
    botProfileId,
    botProfileIds,
    isSolitaire = false,
    scenarioId,
    maxRounds,
    creatorClientId,
  } = req.body;

  const isSolo = Boolean(isSolitaire || isSolitaireMap(mapName));

  // In solo mode, strictly 1 human player and ZERO bots allowed
  const playerConfigs: Array<{ name: string; isAI: boolean; aiProfileId?: string; clientId?: string }> = [
    { name: hostName, isAI: false, clientId: creatorClientId },
  ];
  if (fillWithBots && !isSolo) {
    const requestedBots: string[] =
      Array.isArray(botProfileIds) && botProfileIds.length > 0
        ? botProfileIds.slice(0, 3)
        : [botProfileId || DEFAULT_BOT_PROFILE_ID];

    requestedBots.forEach((profileId, idx) => {
      const profile = getBotProfile(profileId);
      const botName = requestedBots.length > 1 ? `${profile.shortLabel} #${idx + 1} (AI)` : profile.name;
      playerConfigs.push({
        name: botName,
        isAI: true,
        aiProfileId: profile.id,
      });
    });
  }

  const trimmedName = typeof name === 'string' ? name.trim().slice(0, 40) : '';
  const newGame = createInitialGame(
    trimmedName || (isSolo ? 'Solo Scenario' : 'Valley of Wonders'),
    mapName,
    playerConfigs,
    {
      isSolitaire: isSolo,
      scenarioId,
      maxRounds: typeof maxRounds === 'number' ? maxRounds : isSolo ? 20 : undefined,
      creatorClientId,
    }
  );
  newGame.id = allocateUniqueGameCode();
  games.set(newGame.id, newGame);
  persistGames();

  res.status(201).json({ game: sanitizeGameForClient(newGame) });
});

// 3. Fetch single game
app.get('/api/games/:id', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) {
    return res.status(404).json({ error: 'Game not found' });
  }
  if (isSoloGameState(game) && req.query.observe !== '1') {
    reconnectSoloPlayer(game);
  }
  res.json({ game: sanitizeGameForClient(game) });
});

// 3b. Export full backup snapshot (including bookmark snapshots) for authorized player
app.get('/api/games/:id/backup', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) {
    return res.status(404).json({ error: 'Game not found' });
  }
  const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;
  const playerId = typeof req.query.playerId === 'string' ? req.query.playerId : undefined;
  const isSolo = isSoloGameState(game);
  const authorized =
    isSolo ||
    Boolean(clientId && game.creatorClientId && game.creatorClientId === clientId) ||
    Boolean(findExistingPlayer(game, { playerId, clientId }));
  if (!authorized) {
    return res.status(403).json({ error: 'Not authorized to export this match backup.' });
  }
  res.json({ game: sanitizeGameForBackup(game) });
});

// 3c. Restore a persisted match or solo game into the server after code update / restart
app.post('/api/games/restore', (req: Request, res: Response) => {
  const rawGame = req.body?.game;
  const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;

  if (!isValidRestorableGame(rawGame)) {
    return res.status(400).json({ error: 'Invalid game snapshot payload.' });
  }

  const rawId = rawGame.id.trim();
  const normalizedId = isHexGameCode(rawId) ? rawId.toUpperCase() : rawId;
  const existing = games.get(normalizedId);

  if (existing) {
    const canUpgradeSolo = shouldUpgradeSoloServerState(rawGame, existing, clientId);

    if (!canUpgradeSolo) {
      return res.json({ restored: false, game: sanitizeGameForClient(existing) });
    }
  }

  const cloned: GameState = JSON.parse(JSON.stringify(rawGame));
  cloned.id = normalizedId;
  cloned.history = Array.isArray(cloned.history) ? cloned.history : [];
  cloned.redoStack = Array.isArray(cloned.redoStack) ? cloned.redoStack : [];
  cloned.logs = Array.isArray(cloned.logs) ? cloned.logs.slice(0, 50) : [];

  if (isSoloGameState(cloned)) {
    reconnectSoloPlayer(cloned);
    if (clientId && cloned.players[0] && !cloned.players[0].clientId) {
      cloned.players[0].clientId = clientId;
    }
    if (clientId && !cloned.creatorClientId) {
      cloned.creatorClientId = clientId;
    }
  } else {
    sanitizeUniquePlayers(cloned);
  }

  games.set(normalizedId, cloned);
  persistGames();
  if (existing) {
    broadcastGameState(normalizedId);
  }
  return res.status(existing ? 200 : 201).json({
    restored: true,
    game: sanitizeGameForClient(cloned),
  });
});

// 4. Join or reconnect to a game
app.post('/api/games/:id/join', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Match code not found' });

  // Solo games strictly have 1 player: joining or reconnecting always attaches to that sole player
  if (isSoloGameState(game)) {
    const soloPlayer = reconnectSoloPlayer(game);
    persistGames();
    broadcastGameState(game.id);
    return res.json({ game: sanitizeGameForClient(game), player: soloPlayer, reconnected: true });
  }

  const {
    playerName = `Merchant ${game.players.length + 1}`,
    isAI = false,
    clientId,
    playerId,
  } = req.body;

  // Enforce unique representation: match existing active OR resigned player
  // by playerId, clientId, or normalized player name so joining never duplicates a player.
  const existingPlayer = findExistingPlayer(game, { playerId, clientId, playerName });
  if (existingPlayer) {
    if (!existingPlayer.clientId && clientId) {
      existingPlayer.clientId = clientId;
    }
    if (!existingPlayer.resigned) {
      existingPlayer.connected = true;
    }
    game.updatedAt = Date.now();
    persistGames();
    broadcastGameState(game.id);
    return res.json({
      game: sanitizeGameForClient(game),
      player: existingPlayer,
      reconnected: true,
      alreadyResigned: Boolean(existingPlayer.resigned),
    });
  }

  if (game.players.length >= 4) {
    return res.status(400).json({ error: 'Game is full (max 4 players)' });
  }

  // Re-initialize with new player (preserving existing player IDs)
  const playerConfigs: Array<{ id?: string; name: string; isAI: boolean; aiProfileId?: string; clientId?: string }> =
    game.players.map(p => ({
      id: p.id,
      name: p.name,
      isAI: p.isAI,
      aiProfileId: p.aiProfileId,
      clientId: p.clientId,
    }));
  playerConfigs.push({ name: playerName, isAI, clientId });

  const updatedGame = createInitialGame(game.name, game.mapName, playerConfigs, {
    maxRounds: game.maxRounds,
    creatorClientId: game.creatorClientId,
  });
  updatedGame.id = game.id; // Keep same game ID
  updatedGame.creatorPlayerId = game.creatorPlayerId || updatedGame.players[0]?.id;
  games.set(game.id, updatedGame);
  persistGames();
  broadcastGameState(game.id);

  const addedPlayer = updatedGame.players[updatedGame.players.length - 1];
  res.json({ game: sanitizeGameForClient(updatedGame), player: addedPlayer });
});

// 5. Execute Action
app.post('/api/games/:id/action', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Game not found' });

  const action = req.body as GameAction & { playerId?: string; clientId?: string };
  const actingPlayer = action.playerId
    ? game.players.find(p => p.id === action.playerId)
    : undefined;
  if (actingPlayer?.resigned) {
    return res.status(400).json({ success: false, reason: 'Resigned players cannot perform actions' });
  }

  let success = false;
  let reason = '';

  try {
    switch (action.type) {
      case 'RESIGN_GAME': {
        const targetId = action.playerId || game.activePlayerId;
        const result = resignPlayer(game, targetId);
        if (!result.resigned) {
          reason = result.reason || 'Unable to resign';
          break;
        }
        if (result.shouldRemoveMatch) {
          removeGameAndNotify(game.id, 'Match ended and removed after the final player resigned.');
          return res.json({ success: true, removed: true, gameId: game.id });
        }
        persistGames();
        broadcastGameState(game.id);
        return res.json({ success: true, removed: false, game: sanitizeGameForClient(game) });
      }
      case 'MOVE_TRANSPORTER': {
        const check = canMoveTransporter(game, action.transporterId, action.targetHexId, action.playerId, action.targetSide);
        if (!check.valid) {
          reason = check.reason || 'Invalid movement';
          break;
        }
        success = executeMoveTransporter(game, action.transporterId, action.targetHexId, action.playerId, action.targetSide);
        break;
      }
      case 'PICKUP_GOODS': {
        const check = canPickupGoods(game, action.transporterId, action.good, action.amount, action.playerId, action.targetSide);
        if (!check.valid) {
          reason = check.reason || 'Cannot pick up goods';
          break;
        }
        success = executePickupGoods(game, action.transporterId, action.good, action.amount, action.playerId, action.targetSide);
        break;
      }
      case 'DROP_GOODS': {
        const check = canDropGoods(game, action.transporterId, action.good, action.amount, action.playerId, action.targetSide);
        if (!check.valid) {
          reason = check.reason || 'Cannot drop goods';
          break;
        }
        success = executeDropGoods(game, action.transporterId, action.good, action.amount, action.playerId, action.targetSide);
        break;
      }
      case 'BUILD_ROAD': {
        const pId = action.playerId || game.activePlayerId;
        const opts =
          action.buildType || action.bankPair
            ? { buildType: action.buildType, bankPair: action.bankPair }
            : undefined;
        const check = canBuildRoad(
          game,
          pId,
          action.hexA,
          action.hexB,
          action.material,
          action.transporterId,
          opts
        );
        if (!check.valid) {
          reason = check.reason || 'Cannot build road or bridge';
          break;
        }
        success = executeBuildRoad(
          game,
          pId,
          action.hexA,
          action.hexB,
          action.material,
          action.transporterId,
          opts
        );
        break;
      }
      case 'BUILD_FACTORY': {
        const pId = action.playerId || game.activePlayerId;
        const factoryOpts =
          action.mineVariant !== undefined || action.mineSpecialization !== undefined
            ? {
                mineVariant: action.mineVariant,
                mineSpecialization: action.mineSpecialization,
              }
            : undefined;
        const check = canBuildFactory(
          game,
          pId,
          action.hexId,
          action.buildingType,
          action.transporterId,
          factoryOpts
        );
        if (!check.valid) {
          reason = check.reason || 'Cannot construct factory';
          break;
        }
        success = executeBuildFactory(
          game,
          pId,
          action.hexId,
          action.buildingType,
          action.transporterId,
          factoryOpts
        );
        break;
      }
      case 'BUILD_WONDER': {
        const pId = action.playerId || game.activePlayerId;
        const check = canBuildWonder(
          game,
          pId,
          action.transporterId,
          action.amount,
          action.paymentGoods
        );
        if (!check.valid) {
          reason = check.reason || 'Cannot contribute to Wonder';
          break;
        }
        success = executeBuildWonder(
          game,
          pId,
          action.transporterId,
          action.amount,
          action.paymentGoods
        );
        break;
      }
      case 'ADVANCE_PHASE': {
        if (game.phase === 'COMPLETED') {
          reason = 'Game is already completed';
          break;
        }
        advancePhase(
          game,
          action.allowTransporterCargo !== undefined
            ? { allowTransporterCargo: action.allowTransporterCargo }
            : undefined
        );
        // If there are active AI players, trigger their automated moves
        game.players.forEach(p => {
          if (p.isAI && !p.resigned) {
            runBotTurn(game, p.id);
          }
        });
        success = true;
        break;
      }
      case 'UNDO_MOVE': {
        success = undoMove(game);
        if (!success) reason = 'No previous moves in memory to revert';
        break;
      }
      case 'REDO_MOVE': {
        success = redoMove(game);
        if (!success) reason = 'No reverted moves to redo';
        break;
      }
      case 'REVERT_TO_HISTORY': {
        success = revertToHistoryIndex(game, action.targetIndex);
        if (!success) reason = 'Invalid history target index';
        break;
      }
      case 'CREATE_BOOKMARK': {
        const resBm = createSoloBookmark(game, { name: action.name, note: action.note });
        success = resBm.success;
        if (!success) reason = resBm.reason || 'Unable to save bookmark';
        break;
      }
      case 'RESTORE_BOOKMARK': {
        const resBm = restoreSoloBookmark(game, action.bookmarkId);
        success = resBm.success;
        if (!success) reason = resBm.reason || 'Unable to restore bookmark';
        break;
      }
      case 'RENAME_BOOKMARK': {
        const resBm = renameSoloBookmark(game, action.bookmarkId, action.name, action.note);
        success = resBm.success;
        if (!success) reason = resBm.reason || 'Unable to rename bookmark';
        break;
      }
      case 'DELETE_BOOKMARK': {
        const resBm = deleteSoloBookmark(game, action.bookmarkId);
        success = resBm.success;
        if (!success) reason = resBm.reason || 'Unable to delete bookmark';
        break;
      }
      case 'RESEARCH_TECH': {
        const pId = action.playerId || game.activePlayerId;
        const check = canResearchTech(game, pId, action.hexId, action.techId, action.transporterId);
        if (!check.valid) {
          reason = check.reason || 'Insufficient geese or invalid technology requirements';
          break;
        }
        success = executeResearchTech(
          game,
          pId,
          action.hexId,
          action.techId,
          action.transporterId,
          action.upgrades
        );
        break;
      }
      case 'REPLENISH_MINE': {
        const pId = action.playerId || game.activePlayerId;
        const check = canReplenishMine(game, pId, action.hexId);
        if (!check.valid) {
          reason = check.reason || 'Cannot sink new mine shaft here';
          break;
        }
        success = executeReplenishMine(game, pId, action.hexId);
        break;
      }
      default:
        reason = 'Unknown action type';
    }
  } catch (err: any) {
    reason = err.message || 'Error processing action';
  }

  if (success) {
    persistGames();
    broadcastGameState(game.id);
    res.json({ success: true, game: sanitizeGameForClient(game) });
  } else {
    res.status(400).json({ success: false, reason: reason || 'Invalid action according to game rules' });
  }
});

// 6. Resign from a game (removes match if solo or all remaining human players resigned)
app.post('/api/games/:id/resign', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Game not found' });

  const { playerId, clientId } = (req.body || {}) as { playerId?: string; clientId?: string };
  let targetPlayerId =
    (playerId && game.players.find(p => p.id === playerId)?.id) || undefined;

  if (!targetPlayerId && clientId) {
    const byClient = game.players.find(p => p.clientId === clientId && !p.resigned);
    targetPlayerId = byClient?.id;
  }
  if (!targetPlayerId && isSoloGameState(game)) {
    targetPlayerId = game.players[0]?.id;
  }

  if (!targetPlayerId) {
    return res.status(400).json({ success: false, reason: 'Player identity is required to resign' });
  }

  const result = resignPlayer(game, targetPlayerId);
  if (!result.resigned) {
    return res.status(400).json({ success: false, reason: result.reason || 'Unable to resign' });
  }

  if (result.shouldRemoveMatch) {
    removeGameAndNotify(game.id, 'Match ended and removed after the final player resigned.');
    return res.json({ success: true, removed: true, gameId: game.id });
  }

  persistGames();
  broadcastGameState(game.id);
  return res.json({ success: true, removed: false, game: sanitizeGameForClient(game) });
});

// 7. Delete a game (permitted for the match starter or elevated player "John Burt")
app.delete('/api/games/:id', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Game not found' });

  const body = (req.body || {}) as { clientId?: string; playerId?: string; playerName?: string };
  const clientId = body.clientId || (typeof req.query.clientId === 'string' ? req.query.clientId : undefined);
  const playerId = body.playerId || (typeof req.query.playerId === 'string' ? req.query.playerId : undefined);
  const playerName =
    body.playerName ||
    (typeof req.query.playerName === 'string' ? req.query.playerName : undefined) ||
    (typeof req.headers['x-player-name'] === 'string' ? req.headers['x-player-name'] : undefined);

  if (!canDeleteMatch(game, { playerId, clientId, playerName })) {
    return res.status(403).json({ error: 'Only the player who started this match can delete it.' });
  }

  const reason = isElevatedPrivilegedPlayer(playerName)
    ? 'Match was deleted by John Burt.'
    : 'Match was deleted by the player who started it.';
  removeGameAndNotify(game.id, reason);
  return res.json({ success: true, deleted: true, gameId: game.id });
});

// 7b. Rename a game (permitted for active match players, starter, or elevated player "John Burt")
app.patch('/api/games/:id', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Game not found' });

  const body = (req.body || {}) as {
    name?: string;
    clientId?: string;
    playerId?: string;
    playerName?: string;
  };
  const nextName = (body.name || '').trim().slice(0, 40);
  if (!nextName) {
    return res.status(400).json({ error: 'Game name cannot be empty.' });
  }

  if (!canRenameMatch(game, { playerId: body.playerId, clientId: body.clientId, playerName: body.playerName })) {
    return res.status(403).json({ error: 'Only active players in this match or its starter can rename it.' });
  }

  const prevName = game.name;
  game.name = nextName;
  game.updatedAt = Date.now();
  if (prevName !== nextName) {
    addLog(game, `Game renamed from "${prevName}" to "${nextName}"`, body.playerId);
  }
  persistGames();
  broadcastGameState(game.id);
  return res.json({ success: true, game: sanitizeGameForClient(game) });
});

// 8. Reset / Restart game
app.post('/api/games/:id/reset', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Game not found' });

  const isSolo = isSoloGameState(game);
  const playerConfigs = isSolo
    ? [{ id: game.players[0]?.id, name: game.players[0]?.name || 'Solo Sovereign', isAI: false, clientId: game.creatorClientId || game.players[0]?.clientId }]
    : game.players.map(p => ({ id: p.id, name: p.name, isAI: p.isAI, aiProfileId: p.aiProfileId, clientId: p.clientId }));
  const resetGame = createInitialGame(game.name, game.mapName, playerConfigs, {
    isSolitaire: isSolo,
    scenarioId: game.scenarioId,
    maxRounds: game.maxRounds,
    creatorClientId: game.creatorClientId,
  });
  resetGame.id = game.id;
  games.set(game.id, resetGame);
  persistGames();
  broadcastGameState(game.id);

  res.json({ success: true, game: sanitizeGameForClient(resetGame) });
});

// 9. Real-Time Server-Sent Events (SSE) Stream
app.get('/api/games/:id/stream', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);

  if (!game) {
    return res.status(404).end();
  }
  const gameId = game.id;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  if (!sseClients.has(gameId)) {
    sseClients.set(gameId, new Set());
  }
  const clientSet = sseClients.get(gameId)!;
  clientSet.add(res);

  let cleanedUp = false;
  let interval: ReturnType<typeof setInterval> | null = null;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
    clientSet.delete(res);
  };

  // Send current state immediately
  try {
    res.write(`data: ${JSON.stringify(sanitizeGameForClient(game))}\n\n`);
  } catch {
    cleanup();
    return;
  }

  // Keep connection alive with periodic comment ping
  interval = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    try {
      res.write(': ping\n\n');
    } catch {
      cleanup();
    }
  }, 20000);

  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
});

// 9b. Private Per-Player Map Notes (Never broadcast via SSE or visible to other players)
app.get('/api/games/:id/notes', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Game not found' });

  const playerId = typeof req.query.playerId === 'string' ? req.query.playerId : undefined;
  const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;
  const result = listPlayerMapNotes(mapNotesDb, game, { playerId, clientId });
  if (!result.success) {
    return res.status(result.status).json({ error: result.error });
  }
  return res.json({ notes: result.notes });
});

app.post('/api/games/:id/notes', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Game not found' });

  const { playerId, clientId, x, y, text, color } = (req.body || {}) as {
    playerId?: string;
    clientId?: string;
    x: number;
    y: number;
    text: string;
    color?: string;
  };
  const result = createPlayerMapNote(
    mapNotesDb,
    game,
    { playerId, clientId },
    { x, y, text, color }
  );
  if (!result.success) {
    return res.status(result.status).json({ error: result.error });
  }
  persistMapNotes();
  return res.status(201).json({ success: true, note: result.note, notes: result.notes });
});

app.patch('/api/games/:id/notes/:noteId', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Game not found' });

  const { playerId, clientId, text, x, y, color } = (req.body || {}) as {
    playerId?: string;
    clientId?: string;
    text?: string;
    x?: number;
    y?: number;
    color?: string;
  };
  const result = updatePlayerMapNote(
    mapNotesDb,
    game,
    { playerId, clientId },
    req.params.noteId,
    { text, x, y, color }
  );
  if (!result.success) {
    return res.status(result.status).json({ error: result.error });
  }
  persistMapNotes();
  return res.json({ success: true, note: result.note, notes: result.notes });
});

app.delete('/api/games/:id/notes/:noteId', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Game not found' });

  const body = (req.body || {}) as { playerId?: string; clientId?: string };
  const playerId =
    body.playerId || (typeof req.query.playerId === 'string' ? req.query.playerId : undefined);
  const clientId =
    body.clientId || (typeof req.query.clientId === 'string' ? req.query.clientId : undefined);

  const result = deletePlayerMapNote(mapNotesDb, game, { playerId, clientId }, req.params.noteId);
  if (!result.success) {
    return res.status(result.status).json({ error: result.error });
  }
  persistMapNotes();
  return res.json({ success: true, notes: result.notes });
});

app.post('/api/games/:id/notes/restore', (req: Request, res: Response) => {
  const game = findGameByCode(req.params.id);
  if (!game) return res.status(404).json({ error: 'Game not found' });

  const { playerId, clientId, notes } = (req.body || {}) as {
    playerId?: string;
    clientId?: string;
    notes?: MapNote[];
  };
  const auth = resolveAuthorizedNoteOwner(game, { playerId, clientId });
  if ('error' in auth) {
    return res.status(auth.status).json({ error: auth.error });
  }
  if (!Array.isArray(notes)) {
    return res.status(400).json({ error: 'Notes array is required' });
  }

  if (!mapNotesDb[game.id]) mapNotesDb[game.id] = {};
  if (!mapNotesDb[game.id][auth.ownerId]) mapNotesDb[game.id][auth.ownerId] = [];
  const targetList = mapNotesDb[game.id][auth.ownerId];
  const byId = new Map<string, MapNote>(targetList.map(n => [n.id, n]));

  let changed = false;
  for (const rawNote of notes.slice(0, 100)) {
    if (!rawNote || typeof rawNote !== 'object') continue;
    if (
      typeof rawNote.id !== 'string' ||
      !rawNote.id ||
      typeof rawNote.x !== 'number' ||
      !Number.isFinite(rawNote.x) ||
      typeof rawNote.y !== 'number' ||
      !Number.isFinite(rawNote.y) ||
      typeof rawNote.text !== 'string'
    ) {
      continue;
    }
    const cleanText = rawNote.text.trim().slice(0, 240);
    if (!cleanText) continue;

    const existingNote = byId.get(rawNote.id);
    if (!existingNote || Number(rawNote.updatedAt || 0) > Number(existingNote.updatedAt || 0)) {
      const normalized: MapNote = {
        id: rawNote.id.slice(0, 80),
        x: Math.round(rawNote.x * 10) / 10,
        y: Math.round(rawNote.y * 10) / 10,
        text: cleanText,
        color: normalizeMapNoteColor(rawNote.color),
        createdAt: Number(rawNote.createdAt || Date.now()),
        updatedAt: Number(rawNote.updatedAt || Date.now()),
      };
      byId.set(normalized.id, normalized);
      changed = true;
    }
  }

  if (changed) {
    mapNotesDb[game.id][auth.ownerId] = Array.from(byId.values())
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(0, 100);
    persistMapNotes();
  }

  return res.json({
    success: true,
    notes: mapNotesDb[game.id][auth.ownerId].map(n => ({ ...n })),
  });
});

// 10. Google Drive Rulebook Sync Endpoints
app.get('/api/drive-rules', (_req: Request, res: Response) => {
  try {
    ensureDataDir();
    if (fs.existsSync(DRIVE_RULES_INDEX)) {
      const raw = fs.readFileSync(DRIVE_RULES_INDEX, 'utf-8');
      return res.json(JSON.parse(raw));
    }
    return res.json({ files: [] });
  } catch (err) {
    console.error('Failed to read persisted Drive rules:', err);
    return res.json({ files: [] });
  }
});

app.post('/api/drive-rules/sync', (req: Request, res: Response) => {
  try {
    ensureDataDir();
    const {
      files = [],
      diagnostics = null,
      error = null,
    } = (req.body || {}) as {
      files?: Array<{
        id: string;
        name: string;
        mimeType: string;
        path: string;
        modifiedTime?: string;
        size?: string;
        content: string;
      }>;
      diagnostics?: any;
      error?: string | null;
    };

    for (const file of files) {
      const safeName = (file.name || 'rule_file.txt').replace(/[^a-zA-Z0-9._-]/g, '_');
      const targetPath = path.join(DRIVE_RULES_DIR, safeName);
      fs.writeFileSync(targetPath, file.content || '', 'utf-8');
    }

    fs.writeFileSync(
      DRIVE_RULES_INDEX,
      JSON.stringify({ syncedAt: Date.now(), error, diagnostics, files }, null, 2),
      'utf-8'
    );
    return res.json({ success: true, count: files.length });
  } catch (err: any) {
    console.error('Failed to sync Drive rule files:', err);
    return res.status(500).json({ error: err.message || 'Failed to sync Drive rule files' });
  }
});

// Seed an initial demo game only on first boot when no DB file exists yet
loadPersistedGames();
loadPersistedMapNotes();
if (!fs.existsSync(DB_FILE) && games.size === 0) {
  const starter = createInitialGame('Grand Valley Championship', 'river_valley', [
    { name: 'Sovereign Player', isAI: false },
    { name: 'Merchant Baron (AI)', isAI: true },
  ]);
  games.set(starter.id, starter);
  persistGames();
}

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vitePromise = (async () => {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
          watch: null,
        },
        appType: 'spa',
      });
      // Pre-warm main entry in background so the first browser load responds quickly
      if (typeof vite.warmupRequest === 'function') {
        void vite.warmupRequest('/src/main.tsx').catch(() => {});
      }
      return vite;
    })();

    vitePromise.catch(err => {
      console.error('Failed to initialize Vite dev middleware:', err);
      process.exit(1);
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });

    app.use('*', async (req, res, next) => {
      const url = req.originalUrl;
      try {
        const vite = await vitePromise;
        let template = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e: any) {
        try {
          const vite = await vitePromise;
          vite.ssrFixStacktrace(e);
        } catch {
          // ignore if vite failed to initialize
        }
        next(e);
      }
    });
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.on('error', err => {
    console.error('Server listen error:', err);
    process.exit(1);
  });

  const shutdown = () => {
    sseClients.forEach(clients => {
      clients.forEach(client => {
        try {
          client.end();
        } catch {
          // ignore
        }
      });
    });
    sseClients.clear();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Roads & Boats Server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
