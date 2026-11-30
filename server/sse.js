// server/sse.js
// Handles Server-Sent Events (SSE) for real-time frontend updates

let sseClients = [];
const telephonyRegistry = new Map();

function registerUserTelephony(phoneOrUid, uid) {
  if (!phoneOrUid || !uid) return;
  telephonyRegistry.set(String(phoneOrUid), String(uid));
}

function broadcastToUser(uid, eventType, data) {
  const clients = sseClients.filter(c => c.uid === uid);
  if (clients.length === 0) {
    console.log(`[SSE] Broadcast: No active client tab for user ${uid}`);
    return;
  }
  clients.forEach(c => {
    try {
      c.res.write(`data: ${JSON.stringify({ type: eventType, ...data })}\n\n`);
    } catch (err) {}
  });
  console.log(`[SSE] Broadcasted "${eventType}" event to ${clients.length} tabs for user ${uid}`);
}

function broadcastToAll(eventType, data) {
  if (sseClients.length === 0) return;
  sseClients.forEach(c => {
    try {
      c.res.write(`data: ${JSON.stringify({ type: eventType, ...data })}\n\n`);
    } catch (err) {}
  });
  console.log(`[SSE] Broadcasted "${eventType}" event to all ${sseClients.length} tabs`);
}

function addClient(client) {
  sseClients.push(client);
  return sseClients.length;
}

function removeClient(client) {
  sseClients = sseClients.filter(c => c !== client);
  return sseClients.length;
}

export { 
  telephonyRegistry,
  registerUserTelephony,
  broadcastToUser,
  broadcastToAll,
  addClient,
  removeClient
 };
