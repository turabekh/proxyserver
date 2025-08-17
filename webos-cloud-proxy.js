// webos-cloud-proxy.js - Cloud-compatible proxy server
const WebSocket = require("ws");
const https = require("https");
const http = require("http");

const agent = new https.Agent({
  rejectUnauthorized: false,
});

// Get port from environment or default to 8080
const PORT = process.env.PORT || 8080;

// Create HTTP server first (required for some cloud platforms)
const server = http.createServer();

// Create WebSocket server
const wss = new WebSocket.Server({ server });

console.log(`🔗 WebOS Cloud Proxy Server starting on port ${PORT}`);
console.log(
  "This proxy will forward connections to TVs and handle SSL certificates"
);

const clients = new Map(); // Store client connections

wss.on("connection", (clientWs, request) => {
  const clientIP = request.socket.remoteAddress;
  console.log(`📱 Client connected from ${clientIP}`);

  const clientData = {
    mainWs: null,
    inputWs: null,
    clientWs: clientWs,
    clientIP: clientIP,
  };

  clients.set(clientWs, clientData);

  // Handle messages from client (mobile app)
  clientWs.on("message", (message) => {
    try {
      const data = JSON.parse(message.toString());

      // If this is a connection request, establish TV connection
      if (data.type === "connect" && data.tvIP) {
        console.log(
          `🔌 Client ${clientIP} connecting to TV at ${data.tvIP}...`
        );

        // Validate TV IP (basic security)
        if (!isValidTVIP(data.tvIP)) {
          clientWs.send(
            JSON.stringify({
              type: "error",
              message: "Invalid TV IP address",
            })
          );
          return;
        }

        // Main WebSocket connection
        clientData.mainWs = new WebSocket(`wss://${data.tvIP}:3001`, { agent });

        clientData.mainWs.on("open", () => {
          console.log(`✅ Connected to TV ${data.tvIP} for client ${clientIP}`);
          clientWs.send(JSON.stringify({ type: "connected" }));
        });

        clientData.mainWs.on("message", (tvMessage) => {
          const response = JSON.parse(tvMessage.toString());

          // Check if this is an input socket response
          if (response.payload && response.payload.socketPath) {
            console.log(`🎮 Setting up input socket for ${data.tvIP}...`);
            setupInputSocket(clientData, response.payload.socketPath);
          }

          // Forward TV messages to client
          clientWs.send(tvMessage.toString());
        });

        clientData.mainWs.on("error", (error) => {
          console.log(
            `❌ TV connection error for ${data.tvIP}:`,
            error.message
          );
          clientWs.send(
            JSON.stringify({
              type: "error",
              message: `Failed to connect to TV: ${error.message}`,
            })
          );
        });

        clientData.mainWs.on("close", () => {
          console.log(`🔌 TV connection closed for ${data.tvIP}`);
          clientWs.send(JSON.stringify({ type: "disconnected" }));
        });
      } else if (data.type === "input" && clientData.inputWs) {
        // Forward input commands to TV input socket
        clientData.inputWs.send(data.message);
      } else if (
        clientData.mainWs &&
        clientData.mainWs.readyState === WebSocket.OPEN
      ) {
        // Forward client messages to TV main socket
        clientData.mainWs.send(message.toString());
      }
    } catch (error) {
      console.log(`❌ Message parsing error from ${clientIP}:`, error.message);
      clientWs.send(
        JSON.stringify({
          type: "error",
          message: "Invalid message format",
        })
      );
    }
  });

  clientWs.on("close", () => {
    console.log(`📱 Client ${clientIP} disconnected from proxy`);
    const data = clients.get(clientWs);
    if (data) {
      if (data.mainWs) data.mainWs.close();
      if (data.inputWs) data.inputWs.close();
      clients.delete(clientWs);
    }
  });

  clientWs.on("error", (error) => {
    console.log(`❌ Client ${clientIP} error:`, error.message);
  });
});

function setupInputSocket(clientData, socketPath) {
  console.log("📱 Connecting to input socket:", socketPath);

  clientData.inputWs = new WebSocket(socketPath, { agent });

  clientData.inputWs.on("open", () => {
    console.log("✅ Input socket connected!");
    clientData.clientWs.send(
      JSON.stringify({
        type: "input_ready",
        message: "Input socket connected",
      })
    );
  });

  clientData.inputWs.on("error", (error) => {
    console.log("⚠️ Input socket error:", error.message);
    clientData.clientWs.send(
      JSON.stringify({
        type: "input_error",
        message: "Input socket failed",
      })
    );
  });

  clientData.inputWs.on("close", () => {
    console.log("🎮 Input socket closed");
  });
}

// Basic validation for TV IP addresses
function isValidTVIP(ip) {
  const ipRegex =
    /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
  if (!ipRegex.test(ip)) return false;

  // Only allow private IP ranges for security
  const parts = ip.split(".").map(Number);
  return (
    (parts[0] === 192 && parts[1] === 168) || // 192.168.x.x
    parts[0] === 10 || // 10.x.x.x
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) // 172.16-31.x.x
  );
}

// Health check endpoint for cloud platforms
server.on("request", (req, res) => {
  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        status: "healthy",
        connections: clients.size,
        uptime: process.uptime(),
      })
    );
  } else {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("WebOS Proxy Server - Use WebSocket connection");
  }
});

// Start server
server.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 WebOS Cloud Proxy Server running on port ${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
  console.log(`WebSocket endpoint: ws://localhost:${PORT}`);
});

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("📴 Received SIGTERM, shutting down gracefully...");
  server.close(() => {
    console.log("✅ Server closed");
    process.exit(0);
  });
});
