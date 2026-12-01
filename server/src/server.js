import "dotenv/config";
import http from "http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";

import { verifyMailConnection } from "./config/mail.js";

import { connectDB } from "./config/db.js";

import authRoutes from "./routes/authRoutes.js";
import registrationRoutes from "./routes/registrationRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import teamRoutes from "./routes/teamRoutes.js";
import auctionRoutes from "./routes/auctionRoutes.js";
import uploadRoutes from "./routes/uploadRoutes.js";

// Live scoring routes
import matchRoutes from "./routes/matchRoutes.js";
import publicMatchRoutes from "./routes/publicMatchRoutes.js";

import superAdminRoutes from "./routes/superAdminRoutes.js";
import saasRoutes from "./routes/saasRoutes.js";
import tournamentRoutes from "./routes/tournamentRoutes.js";

import publicTournamentRoutes from "./routes/publicTournamentRoutes.js";

import paymentRoutes from "./routes/paymentRoutes.js";

import profileRoutes from "./routes/profileRoutes.js";

import contactRoutes from "./routes/contact.routes.js";
import casualCricketRoutes from "./routes/casualCricketRoutes.js";

// Socket.IO
import { initializeAuctionSocket } from "./socket/auctionSocket.js";
import { configureScoringSocket } from "./socket/scoringSocket.js";

import adminManagementRoutes from "./routes/adminManagement.routes.js";

import playerPaymentRoutes from "./routes/playerPayment.routes.js";
import teamPaymentRoutes from "./routes/teamPaymentRoutes.js";
import adminPaymentRoutes from "./routes/adminPayment.routes.js";

import auctionManagementRoutes from "./routes/auctionManagementRoutes.js";
import auctionFormatRoutes from "./routes/auctionFormatRoutes.js";

import directTieBreakRoutes from "./routes/directTieBreakRoutes.js";

import { notFound, errorHandler } from "./middleware/error.js";

// use this where ever necessary
// router.use(requireSubscription);

const app = express();
// Trust the reverse proxy
app.set("trust proxy", 1);
app.use(helmet());

const allowedOrigins = [
  "https://wekhiladi.in",
  "https://www.wekhiladi.in",
  "https://wekhiladi-staging.netlify.app",
  "http://localhost:5173",
  "http://localhost:3000",
];

const corsOptions = {
  origin: (origin, callback) => {
    // Allow requests without an Origin header
    if (!origin) {
      return callback(null, true);
    }

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    console.error("Blocked CORS origin:", origin);

    return callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(cors(corsOptions));

app.use(express.json({ limit: "1mb" }));

app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
  }),
);

verifyMailConnection().catch((error) => {
  console.error("SMTP connection failed:", error.message);
});

// Health check
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    app: "SACL 2.0 API",
  });
});

app.use("/api/payments", paymentRoutes);

// Existing routes
app.use("/api/auth", authRoutes);
app.use("/api/registrations", registrationRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/team", teamRoutes);
app.use("/api/auction", auctionRoutes);
app.use("/api/uploads", uploadRoutes);

// Live scoring routes
app.use("/api/matches", matchRoutes);
app.use("/api/public/matches", publicMatchRoutes);
app.use("/api/public/tournaments", publicTournamentRoutes);

app.use("/api/super-admin", superAdminRoutes);
app.use("/api/saas", saasRoutes);
app.use("/api/tournaments", tournamentRoutes);
app.use("/api/admin", adminManagementRoutes);

app.use("/api/player-payment", playerPaymentRoutes);
app.use("/api/team-payment", teamPaymentRoutes);
app.use("/api/admin/payments", adminPaymentRoutes);

app.use("/api/users", profileRoutes);

app.use("/api/contact", contactRoutes);

app.use("/api/auction-management", auctionManagementRoutes);
app.use("/api/auction-formats", auctionFormatRoutes);
app.use("/api/quick-cricket", casualCricketRoutes);

app.use("/api/auctions", directTieBreakRoutes);
// Error handling
app.use(notFound);
app.use(errorHandler);

// HTTP server
const server = http.createServer(app);

// Initialize existing Socket.IO server
const io = initializeAuctionSocket(server);

// Register scoring events on the SAME Socket.IO instance
configureScoringSocket(io);

app.set("io", io);

const PORT = process.env.PORT || 5000;

connectDB()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`SACL API running on ${PORT}`);
    });
  })
  .catch((err) => {
    console.error("Startup failed:", err);
    process.exit(1);
  });
