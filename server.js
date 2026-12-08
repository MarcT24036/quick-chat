// ------------------------------------------------------------------
// Chat 1-a-1 ephemere (avec noms)
// ------------------------------------------------------------------
// Principe :
//  - Un salon n'existe qu'en memoire vive (la Map "rooms").
//  - Les messages NE SONT JAMAIS stockes : ils sont relayes en direct.
//  - Max 2 participants par salon.
//  - Chaque participant a un nom :
//      * l'hote (celui qui cree le lien) choisit un pseudo ;
//      * l'invite (celui qui clique) est affiche avec son email,
//        email que l'hote a saisi au moment de creer le salon.
//  - Quand les 2 sont partis, le salon meurt apres un delai de grace.
// ------------------------------------------------------------------

import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);

app.use(express.static("public"));

// rooms : roomId -> { members: Map<socketId, name>, killTimer }
const rooms = new Map();

const GRACE_MS = 10_000; // delai avant de tuer un salon vide (anti-refresh)

io.on("connection", (socket) => {
  // --- Rejoindre un salon -----------------------------------------
  // payload : { roomId, name }
  socket.on("join", ({ roomId, name } = {}) => {
    if (typeof roomId !== "string" || roomId.length < 4) {
      socket.emit("error_msg", "Identifiant de salon invalide.");
      return;
    }
    const displayName = (typeof name === "string" && name.trim()) ? name.trim().slice(0, 80) : "Anonyme";

    let room = rooms.get(roomId);

    // Salon plein (deja 2 personnes) -> on refuse
    if (room && room.members.size >= 2) {
      socket.emit("room_full");
      return;
    }

    if (!room) {
      room = { members: new Map(), killTimer: null };
      rooms.set(roomId, room);
    }

    // Un salon qui allait mourir reprend vie si quelqu'un revient
    if (room.killTimer) {
      clearTimeout(room.killTimer);
      room.killTimer = null;
    }

    room.members.set(socket.id, displayName);
    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.name = displayName;

    // On confirme au nouvel arrivant + on lui donne le nom de l'autre (s'il est deja la)
    const others = [...room.members.entries()]
      .filter(([id]) => id !== socket.id)
      .map(([, n]) => n);
    socket.emit("joined", { count: room.members.size, peerName: others[0] || null });

    // On previent l'autre de l'arrivee, avec le nom
    socket.to(roomId).emit("peer_joined", { name: displayName });
  });

  // --- Relais d'un message -----------------------------------------
  socket.on("message", (text) => {
    const roomId = socket.data.roomId;
    if (!roomId || typeof text !== "string") return;
    socket.to(roomId).emit("message", {
      text: text.slice(0, 4000),
      name: socket.data.name,
      at: Date.now(),
    });
  });

  // --- "en train d'ecrire" -----------------------------------------
  socket.on("typing", (isTyping) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    socket.to(roomId).emit("typing", Boolean(isTyping));
  });

  // --- Depart --------------------------------------------------------
  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;

    room.members.delete(socket.id);
    socket.to(roomId).emit("peer_left", { name: socket.data.name });

    if (room.members.size === 0) {
      room.killTimer = setTimeout(() => rooms.delete(roomId), GRACE_MS);
    }
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`Chat ephemere en ecoute sur http://localhost:${PORT}`);
});