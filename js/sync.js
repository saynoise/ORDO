const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SHEET_UPDATE_DEBOUNCE_MS = 180;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : "Erro de conexão inesperado.";
}

function createPeer(peerFactory, id) {
  if (peerFactory) {
    return peerFactory(id);
  }
  if (typeof globalThis.Peer !== "function") {
    throw new Error("PeerJS não foi carregado. Verifique sua conexão e recarregue a página.");
  }
  return new globalThis.Peer(id);
}

export function generateRoomCode(random = Math.random) {
  if (typeof random !== "function") {
    throw new TypeError("Random source must be a function.");
  }
  const cryptoObject = globalThis.crypto;
  if (typeof cryptoObject?.getRandomValues === "function") {
    const bytes = cryptoObject.getRandomValues(new Uint8Array(8));
    return [...bytes]
      .map((byte) => ROOM_ALPHABET[byte % ROOM_ALPHABET.length])
      .join("");
  }
  return Array.from({ length: 8 }, () => {
    const value = random();
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value >= 1) {
      throw new RangeError("Random source must return a number in [0, 1).");
    }
    return ROOM_ALPHABET[Math.floor(value * ROOM_ALPHABET.length)];
  }).join("");
}

export function initGM({
  roomId = generateRoomCode(),
  onSheets = () => {},
  onRoll = () => {},
  onStatus = () => {},
  peerFactory,
} = {}) {
  if (typeof roomId !== "string" || !roomId.trim()) {
    throw new TypeError("The room code must be a non-empty string.");
  }
  if (![onSheets, onRoll, onStatus].every((callback) => typeof callback === "function")) {
    throw new TypeError("Synchronization callbacks must be functions.");
  }

  const connections = new Map();
  const sheets = new Map();
  const peerSheets = new Map();
  let closed = false;
  const peer = createPeer(peerFactory, roomId.trim());

  function reportStatus(state, details = {}) {
    if (!closed) {
      onStatus({ state, roomId: peer.id ?? roomId.trim(), connectedCount: connections.size, ...details });
    }
  }

  function publishSheets() {
    onSheets([...sheets.values()]);
  }

  function removeConnection(peerId) {
    connections.delete(peerId);
    const sheetId = peerSheets.get(peerId);
    if (sheetId !== undefined) {
      const sheet = sheets.get(sheetId);
      if (sheet?.peerId === peerId) {
        sheets.delete(sheetId);
      }
      peerSheets.delete(peerId);
      publishSheets();
    }
    reportStatus("open");
  }

  function handleMessage(peerId, message) {
    if (!isRecord(message)) {
      return;
    }

    if (
      message.type === "sheet:update" &&
      typeof message.sheetId === "string" &&
      message.sheetId.length > 0 &&
      isRecord(message.sheet)
    ) {
      const previousSheetId = peerSheets.get(peerId);
      if (previousSheetId && previousSheetId !== message.sheetId) {
        const previousSheet = sheets.get(previousSheetId);
        if (previousSheet?.peerId === peerId) {
          sheets.delete(previousSheetId);
        }
      }
      peerSheets.set(peerId, message.sheetId);
      sheets.set(message.sheetId, {
        peerId,
        sheetId: message.sheetId,
        sheet: message.sheet,
      });
      publishSheets();
      return;
    }

    if (message.type === "roll" && isRecord(message.payload)) {
      onRoll({ ...message.payload, peerId });
    }
  }

  peer.on("open", (id) => {
    reportStatus("open", { roomId: id });
  });

  peer.on("connection", (connection) => {
    const peerId = connection.peer;
    connection.on("open", () => {
      if (closed) {
        connection.close();
        return;
      }
      connections.set(peerId, connection);
      reportStatus("open");
    });
    connection.on("data", (message) => handleMessage(peerId, message));
    connection.on("close", () => removeConnection(peerId));
    connection.on("error", (error) => {
      reportStatus("error", { message: errorMessage(error) });
    });
  });

  peer.on("error", (error) => {
    reportStatus("error", { message: errorMessage(error) });
  });
  peer.on("disconnected", () => {
    reportStatus("disconnected");
  });

  reportStatus("connecting");

  return {
    peer,
    close() {
      if (closed) {
        return;
      }
      closed = true;
      for (const connection of connections.values()) {
        connection.close();
      }
      connections.clear();
      sheets.clear();
      peerSheets.clear();
      peer.destroy();
      onSheets([]);
      onStatus({ state: "closed", connectedCount: 0 });
    },
  };
}

export function connectToGM(roomCode, {
  getSheet,
  getSheetId,
  subscribe,
  onStatus = () => {},
  peerFactory,
  debounceMs = SHEET_UPDATE_DEBOUNCE_MS,
} = {}) {
  if (typeof roomCode !== "string" || !roomCode.trim()) {
    throw new TypeError("Informe o código da sala do Mestre.");
  }
  if (![getSheet, getSheetId, subscribe].every((callback) => typeof callback === "function")) {
    throw new TypeError("Sheet access and subscription callbacks are required.");
  }
  if (typeof onStatus !== "function") {
    throw new TypeError("The status callback must be a function.");
  }
  if (!Number.isFinite(debounceMs) || debounceMs < 0) {
    throw new RangeError("The synchronization debounce must be a non-negative number.");
  }

  const peer = createPeer(peerFactory);
  let connection = null;
  let timer = null;
  let disposed = false;
  let unsubscribe = () => {};

  function reportStatus(state, details = {}) {
    if (!disposed || state === "disconnected" || state === "error") {
      onStatus({ state, roomCode: roomCode.trim(), ...details });
    }
  }

  function dispose(closePeer = true) {
    if (disposed) {
      return;
    }
    disposed = true;
    if (timer !== null) {
      globalThis.clearTimeout(timer);
      timer = null;
    }
    unsubscribe();
    if (connection?.open) {
      connection.close();
    }
    if (closePeer) {
      peer.destroy();
    }
  }

  function fail(error) {
    if (disposed) {
      return;
    }
    dispose();
    onStatus({
      state: "error",
      roomCode: roomCode.trim(),
      message: errorMessage(error),
    });
  }

  function sendSheet() {
    if (disposed || !connection?.open) {
      return false;
    }
    try {
      const sheet = getSheet();
      const sheetId = getSheetId();
      if (!isRecord(sheet) || typeof sheetId !== "string" || !sheetId) {
        throw new TypeError("A ficha ativa ou seu identificador é inválido.");
      }
      connection.send({
        type: "sheet:update",
        sheetId,
        sheet: JSON.parse(JSON.stringify(sheet)),
      });
      return true;
    } catch (error) {
      reportStatus("error", { message: errorMessage(error) });
      return false;
    }
  }

  function scheduleSheet() {
    if (disposed) {
      return;
    }
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
    timer = globalThis.setTimeout(() => {
      timer = null;
      sendSheet();
    }, debounceMs);
  }

  unsubscribe = subscribe(scheduleSheet);

  peer.on("open", () => {
    if (disposed) {
      return;
    }
    reportStatus("connecting");
    connection = peer.connect(roomCode.trim(), { reliable: true });
    connection.on("open", () => {
      if (disposed) {
        return;
      }
      reportStatus("connected");
      sendSheet();
    });
    connection.on("close", () => {
      if (!disposed) {
        dispose();
        onStatus({ state: "disconnected", roomCode: roomCode.trim() });
      }
    });
    connection.on("error", fail);
  });

  peer.on("error", fail);
  peer.on("disconnected", () => {
    if (!disposed) {
      dispose();
      onStatus({ state: "disconnected", roomCode: roomCode.trim() });
    }
  });

  reportStatus("connecting");

  return {
    disconnect() {
      if (disposed) {
        return;
      }
      dispose();
      onStatus({ state: "disconnected", roomCode: roomCode.trim() });
    },
    sendRoll(event) {
      if (disposed || !connection?.open || !isRecord(event)) {
        return false;
      }
      try {
        connection.send({
          type: "roll",
          payload: {
            ...JSON.parse(JSON.stringify(event)),
            sheetId: getSheetId(),
            agentName: getSheet().agentName ?? "Agente",
            timestamp: new Date().toISOString(),
          },
        });
        return true;
      } catch (error) {
        reportStatus("error", { message: errorMessage(error) });
        return false;
      }
    },
  };
}
