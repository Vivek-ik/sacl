import Tournament from "../models/Tournament.js";
import Team from "../models/Team.js";
import Auction from "../models/Auction.js"; // adjust path to your Auction model

const publicFields =
  "name season description format startDate endDate venue city teamLimit squadSize purseTotal status auctionStatus organization";

async function getTournamentAvailability(tournament) {
  const registeredTeams = await Team.countDocuments({
    tournament: tournament._id,
    approvalStatus: { $in: ["pending", "approved"] },
  });

  return {
    ...tournament.toObject(),
    registeredTeams,
    spotsRemaining: Math.max(0, tournament.teamLimit - registeredTeams),
    canApply:
      tournament.status === "upcoming" &&
      registeredTeams < tournament.teamLimit,
  };
}

// GET /api/public/tournaments
export async function getPublicTournaments(req, res, next) {
  try {
    const tournaments = await Tournament.find({
      status: { $in: ["draft", "upcoming", "active"] },
    })
      .select(publicFields)
      .populate("organization", "name")
      .sort({ startDate: 1 })
      .lean();

    const tournamentIds = tournaments.map((t) => t._id);

    // Fetch auctions linked to these tournaments in one query
    const auctions = await Auction.find({
      tournament: { $in: tournamentIds },
    })
      .sort({ scheduledAt: -1, createdAt: -1 })
      .lean();

    const auctionByTournamentId = new Map();
    for (const auction of auctions) {
      const key = String(auction.tournament);
      if (!auctionByTournamentId.has(key)) {
        auctionByTournamentId.set(key, auction);
      }
    }

    const results = await Promise.all(
      tournaments.map(async (tournament) => {
        const registeredTeams = await Team.countDocuments({
          tournament: tournament._id,
          approvalStatus: { $in: ["pending", "approved"] },
        });

        const rawAuction = auctionByTournamentId.get(String(tournament._id));

        return {
          ...tournament,
          registeredTeams,
          spotsRemaining: Math.max(0, tournament.teamLimit - registeredTeams),
          canApply:
            tournament.status === "upcoming" &&
            registeredTeams < tournament.teamLimit,
          auction: rawAuction
            ? {
                _id: rawAuction._id,
                auctionName: rawAuction.auctionName || rawAuction.name || "",
                status: rawAuction.status || "NOT_STARTED",
                scheduledAt:
                  rawAuction.scheduledAt || tournament.startDate || null,
              }
            : null,
        };
      }),
    );

    res.json({
      success: true,
      tournaments: results,
    });
  } catch (error) {
    next(error);
  }
}

// GET /api/public/tournaments/:id
export async function getPublicTournamentById(req, res, next) {
  try {
    const tournament = await Tournament.findOne({
      _id: req.params.id,
      status: { $in: ["upcoming", "active"] },
    })
      .select(publicFields)
      .populate("organization", "name");

    if (!tournament) {
      return res.status(404).json({
        success: false,
        message: "Tournament not found",
      });
    }

    const result = await getTournamentAvailability(tournament);

    res.json({
      success: true,
      tournament: result,
    });
  } catch (error) {
    next(error);
  }
}
