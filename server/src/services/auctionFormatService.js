import mongoose from "mongoose";
import Auction from "../models/Auction.js";
import Tournament from "../models/Tournament.js";
import Team from "../models/Team.js";
import Player from "../models/Player.js";

function getMaxSquadSize(tournament) {
  return Math.min(13, Number(tournament?.squadSize || 13));
}

const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

const validId = (id) => mongoose.isValidObjectId(id);

const sameId = (a, b) => String(a?._id || a) === String(b?._id || b);

async function getAuction(auctionId) {
  if (!validId(auctionId)) throw fail("Invalid auction ID.");

  const auction = await Auction.findById(auctionId);
  if (!auction) throw fail("Auction not found.", 404);

  if (!["SNAKE_DRAFT", "DIRECT_SELECTION"].includes(auction.auctionFormat)) {
    throw fail("This operation is not available for this auction format.", 409);
  }

  return auction;
}

async function getApprovedTeams(auction) {
  return Team.find({
    organization: auction.organization,
    tournament: auction.tournament,
    approvalStatus: "approved",
  }).sort({ createdAt: 1, _id: 1 });
}

async function getTeamForOwner(auction, teamId, userId) {
  if (!validId(teamId)) throw fail("Invalid team ID.");

  const team = await Team.findOne({
    _id: teamId,
    organization: auction.organization,
    tournament: auction.tournament,
    primaryOwner: userId,
    approvalStatus: "approved",
  });

  if (!team)
    throw fail("You do not own an approved team in this tournament.", 403);
  return team;
}

async function getAvailablePlayer(auction, playerId) {
  if (!validId(playerId)) throw fail("Invalid player ID.");

  const player = await Player.findOne({
    _id: playerId,
    tournament: auction.tournament,
    approvalStatus: "approved",
    auctionStatus: "AVAILABLE",
  });

  if (!player) throw fail("Player is not available for selection.", 409);
  return player;
}

async function getTournament(auction) {
  const tournament = await Tournament.findOne({
    _id: auction.tournament,
    organization: auction.organization,
  });

  if (!tournament) throw fail("Tournament not found.", 404);
  return tournament;
}

function assertTeamHasRoom(team, tournament) {
  const maxSquadSize = Number(tournament.squadSize || 13);

  if ((team.squad || []).length >= maxSquadSize) {
    throw fail(`Team squad is full. Maximum size is ${maxSquadSize}.`, 409);
  }
}

async function assignPlayer({ auction, team, player, userId, price = 0 }) {
  const tournament = await getTournament(auction);

  assertTeamHasRoom(team, tournament);

  const amount = Number(price);

  if (!Number.isFinite(amount) || amount < 0) {
    throw fail("Invalid player selection price.");
  }

  if (Number(team.purseRemaining || 0) < amount) {
    throw fail("Insufficient team purse.", 409);
  }

  // Guard against two teams selecting the same player simultaneously.
  const claimedPlayer = await Player.findOneAndUpdate(
    {
      _id: player._id,
      tournament: auction.tournament,
      approvalStatus: "approved",
      auctionStatus: "AVAILABLE",
    },
    {
      $set: {
        auctionStatus: "SOLD",
        soldTo: team._id,
        soldPrice: amount,
      },
    },
    { new: true },
  );

  if (!claimedPlayer) {
    throw fail("This player has just been selected by another team.", 409);
  }

  const updatedTeam = await Team.findOneAndUpdate(
    {
      _id: team._id,
      organization: auction.organization,
      tournament: auction.tournament,
      approvalStatus: "approved",
      purseRemaining: { $gte: amount },
      $expr: {
        $lt: [
          { $size: { $ifNull: ["$squad", []] } },
          getMaxSquadSize(tournament),
        ],
      },
    },
    {
      $inc: { purseRemaining: -amount },
      $addToSet: { squad: claimedPlayer._id },
    },
    { new: true },
  );

  if (!updatedTeam) {
    // Restore player availability if the team update failed.
    await Player.updateOne(
      {
        _id: claimedPlayer._id,
        auctionStatus: "SOLD",
        soldTo: team._id,
      },
      {
        $set: {
          auctionStatus: "AVAILABLE",
          soldTo: null,
          soldPrice: null,
        },
      },
    );

    throw fail(
      "Team purse or squad capacity changed. Refresh and try again.",
      409,
    );
  }

  return { player: claimedPlayer, team: updatedTeam };
}

/**
 * Initialize Snake Draft.
 * Team order is based on approved team creation order.
 * The first round moves forward; the next round reverses.
 */
export async function initializeSnakeDraft(auctionId, userId) {
  const auction = await getAuction(auctionId);

  if (auction.auctionFormat !== "SNAKE_DRAFT") {
    throw fail("This auction is not configured for Snake Draft.");
  }

  if (auction.draft?.initialized) {
    throw fail("Snake Draft has already been initialized.", 409);
  }

  if (auction.status !== "IDLE") {
    throw fail("Auction must be idle before initializing the draft.", 409);
  }

  const teams = await getApprovedTeams(auction);

  if (teams.length < 2) {
    throw fail("At least two approved teams are required.", 409);
  }

  auction.draft = {
    initialized: true,
    completed: false,
    teamOrder: teams.map((team) => team._id),
    currentIndex: 0,
    currentRound: 1,
    pickNumber: 0,
    picks: [],
  };

  auction.updatedBy = userId;
  await auction.save();

  return getDraftSnapshot(auctionId);
}

/**
 * Make the current Snake Draft pick.
 * A team can only pick when it is its turn.
 */
export async function makeSnakeDraftPick({
  auctionId,
  teamId,
  playerId,
  userId,
}) {
  const auction = await getAuction(auctionId);

  if (!auction.draft?.initialized || auction.draft.completed) {
    throw fail("Snake Draft is not active.", 409);
  }

  const order = auction.draft.teamOrder || [];
  const currentTeamId = order[auction.draft.currentIndex];

  if (!currentTeamId || String(currentTeamId) !== String(teamId)) {
    throw fail("It is not this team's turn to pick.", 403);
  }

  const team = await getTeamForOwner(auction, teamId, userId);
  const player = await getAvailablePlayer(auction, playerId);

  // Flat selection price; set selectionPrice on Auction to charge for picks.
  const price = Number(auction.selectionPrice || 0);

  const assigned = await assignPlayer({
    auction,
    team,
    player,
    userId,
    price,
  });

  const pickNumber = Number(auction.draft.pickNumber || 0) + 1;
  const round = Number(auction.draft.currentRound || 1);

  auction.draft.picks.push({
    round,
    pickNumber,
    team: team._id,
    player: player._id,
    pickedBy: userId,
    pickedAt: new Date(),
  });

  const nextIndex = auction.draft.currentIndex + 1;

  if (nextIndex < order.length) {
    auction.draft.currentIndex = nextIndex;
  } else {
    const nextRound = round + 1;
    const reverseOrder = nextRound % 2 === 0;

    auction.draft.currentRound = nextRound;
    auction.draft.currentIndex = reverseOrder ? order.length - 1 : 0;
  }

  // Complete the draft once all approved players have been selected
  // or every team has reached its squad size.
  const tournament = await getTournament(auction);
  const teams = await getApprovedTeams(auction);

  const allTeamsFull = teams.every(
    (item) =>
      (item._id.equals(team._id)
        ? assigned.team.squad.length
        : (item.squad || []).length) >= Number(tournament.squadSize || 13),
  );

  const remainingPlayers = await Player.countDocuments({
    tournament: auction.tournament,
    approvalStatus: "approved",
    auctionStatus: "AVAILABLE",
  });

  if (allTeamsFull || remainingPlayers === 0) {
    auction.draft.completed = true;
    auction.status = "COMPLETED";
  }

  auction.updatedBy = userId;
  await auction.save();

  return getDraftSnapshot(auctionId);
}

/**
 * Direct Selection.
 * Team owners can select any approved, available player.
 */
export async function makeDirectSelection({
  auctionId,
  teamId,
  playerId,
  userId,
}) {
  const auction = await getAuction(auctionId);

  if (auction.auctionFormat !== "DIRECT_SELECTION") {
    throw fail("This auction is not configured for Direct Selection.");
  }

  if (auction.status === "COMPLETED") {
    throw fail("This auction has been completed.", 409);
  }

  const team = await getTeamForOwner(auction, teamId, userId);
  const player = await getAvailablePlayer(auction, playerId);

  const price = Number(auction.selectionPrice || 0);

  const assigned = await assignPlayer({
    auction,
    team,
    player,
    userId,
    price,
  });

  auction.directSelections.push({
    team: assigned.team._id,
    player: assigned.player._id,
    selectedBy: userId,
    selectedAt: new Date(),
  });

  auction.updatedBy = userId;
  await auction.save();

  return getDirectSelectionSnapshot(auctionId);
}

export async function getDraftSnapshot(auctionId) {
  const auction = await Auction.findById(auctionId)
    .populate("draft.teamOrder", "name purseRemaining squad")
    .populate("draft.picks.team", "name")
    .populate("draft.picks.player", "fullName category role photo")
    .populate("draft.picks.pickedBy", "name");

  if (!auction) throw fail("Auction not found.", 404);

  const currentTeam =
    auction.draft?.teamOrder?.[auction.draft.currentIndex] || null;

  return {
    auction,
    currentTeam,
  };
}

export async function getDirectSelectionSnapshot(auctionId, user) {
  let auction = await Auction.findById(auctionId);

  if (!auction) {
    throw fail("Auction not found.", 404);
  }

  auction = await syncDirectAuctionSchedule(auction);

  const isManager =
    ["super_admin", "admin", "org_admin"].includes(user?.role) ||
    (user?.role === "auctioneer" &&
      (auction.assignedAuctioneers || []).some(
        (id) => String(id?._id || id) === String(user?._id),
      ));

  const result = await Auction.findById(auctionId)
    // Team submissions
    .populate("directAuction.submissions.team", "name primaryOwner logo")
    .populate(
      "directAuction.submissions.bids.player",
      "fullName category role photo battingStyle bowlingStyle",
    )

    // Tie-break players and eligible teams
    .populate(
      "directAuction.ties.player",
      "fullName category role photo battingStyle bowlingStyle",
    )
    .populate(
      "directAuction.ties.eligibleTeams",
      "name logo purseRemaining squad",
    )
    .populate("directAuction.ties.bids.team", "name logo purseRemaining")
    .populate("directAuction.ties.resolvedTeam", "name logo")
    .populate(
      "directAuction.awards.player",
      "fullName category role photo battingStyle bowlingStyle",
    )
    .populate("directAuction.awards.team", "name logo purseRemaining")

    // Direct selection history
    .populate("directSelections.team", "name logo")
    .populate(
      "directSelections.player",
      "fullName category role photo battingStyle bowlingStyle",
    );

  const data = result.toObject();

  if (!isManager) {
    const ownedTeam = await Team.findOne({
      organization: auction.organization,
      tournament: auction.tournament,
      primaryOwner: user?._id,
      approvalStatus: "approved",
    }).select("_id");

    data.directAuction.submissions = data.directAuction.submissions.filter(
      (submission) =>
        ownedTeam &&
        String(submission.team?._id || submission.team) ===
          String(ownedTeam._id),
    );
  }

  return { auction: data };
}

const DEFAULT_CATEGORY_LIMITS = {
  ICONIC: { min: 5000, max: 15000 },
  A: { min: 3000, max: 10000 },
  B: { min: 2000, max: 7000 },
  C: { min: 1000, max: 5000 },
  D: { min: 500, max: 3000 },
};

function getCategoryLimit(auction, category) {
  const configured = auction.directAuction.categoryLimits?.get
    ? auction.directAuction.categoryLimits.get(category)
    : auction.directAuction.categoryLimits?.[category];

  return configured || DEFAULT_CATEGORY_LIMITS[category];
}

function getPlayerLimit(auction, playerId, category) {
  const override = auction.directAuction.playerBidLimits.find((item) =>
    sameId(item.player, playerId),
  );

  return override || getCategoryLimit(auction, category);
}

function validateBidAmount(amount, limits) {
  const value = Number(amount);

  if (!Number.isSafeInteger(value)) {
    throw fail("Bid must be a whole number.", 400);
  }

  if (!limits) {
    throw fail("Bid limits are not configured for this player category.");
  }

  if (value < limits.min || value > limits.max) {
    throw fail(`Bid must be between ₹${limits.min} and ₹${limits.max}.`, 400);
  }

  return value;
}

function getSubmission(auction, teamId) {
  return auction.directAuction.submissions.find((submission) =>
    sameId(submission.team, teamId),
  );
}

function getDirectTeamPlayerCount(team) {
  return (team.squad || []).length;
}

function assertDirectSubmissionOpen(auction) {
  if (auction.auctionFormat !== "DIRECT_SELECTION") {
    throw fail("This auction is not configured for Direct Selection.", 409);
  }

  if (auction.directAuction.status !== "SUBMISSION_OPEN") {
    throw fail("Bid submissions are not currently open.", 409);
  }

  const deadline = auction.directAuction.submissionDeadline;

  if (deadline && new Date(deadline).getTime() <= Date.now()) {
    throw fail("The submission deadline has passed.", 409);
  }
}

function assertCanAward(auction) {
  if (!["REVIEW", "TIE_BREAK"].includes(auction.directAuction.status)) {
    throw fail("Close submissions before awarding players.", 409);
  }
}

/**
 * Organizer opens the submission window.
 */
export async function openDirectSubmissions({
  auctionId,
  deadline,
  categoryLimits,
  userId,
}) {
  const auction = await getAuction(auctionId);

  if (auction.auctionFormat !== "DIRECT_SELECTION") {
    throw fail("This auction is not configured for Direct Selection.");
  }

  if (auction.directAuction.status !== "DRAFT") {
    throw fail("Submissions can only be opened from DRAFT status.", 409);
  }

  const parsedDeadline = deadline ? new Date(deadline) : null;

  if (
    !parsedDeadline ||
    Number.isNaN(parsedDeadline.getTime()) ||
    parsedDeadline.getTime() <= Date.now()
  ) {
    throw fail("Please provide a valid future submission deadline.");
  }

  if (categoryLimits) {
    for (const [category, limits] of Object.entries(categoryLimits)) {
      if (!["ICONIC", "A", "B", "C", "D"].includes(category)) {
        throw fail(`Invalid player category: ${category}`);
      }

      const min = Number(limits.min);
      const max = Number(limits.max);

      if (
        !Number.isSafeInteger(min) ||
        !Number.isSafeInteger(max) ||
        min < 0 ||
        max < min
      ) {
        throw fail(`Invalid bid limits for ${category}.`);
      }
    }

    auction.directAuction.categoryLimits = {
      ...DEFAULT_CATEGORY_LIMITS,
      ...categoryLimits,
    };
  }

  auction.directAuction.status = "SUBMISSION_OPEN";
  auction.directAuction.submissionDeadline = parsedDeadline;
  auction.updatedBy = userId;

  await auction.save();

  return getDirectSelectionSnapshot(auctionId);
}

/**
 * Team owner submits one sealed batch.
 * A team cannot modify its submission after sending it.
 */
export async function submitDirectBids({ auctionId, teamId, bids, userId }) {
  let auction = await getAuction(auctionId);
  auction = await syncDirectAuctionSchedule(auction);

  assertDirectSubmissionOpen(auction);

  const team = await getTeamForOwner(auction, teamId, userId);

  if (getSubmission(auction, team._id)) {
    throw fail("Your bid submission is already locked.", 409);
  }

  if (!Array.isArray(bids) || bids.length === 0) {
    throw fail("Select at least one player and enter a bid.");
  }
  const tournament = await getTournament(auction);
  const maxSquadSize = getMaxSquadSize(tournament);
  const currentSquadSize = getDirectTeamPlayerCount(team);
  const remainingSlots = Math.max(0, maxSquadSize - currentSquadSize);

  if (remainingSlots === 0) {
    throw fail("Your team has already reached the squad limit.", 409);
  }

  if (!Array.isArray(bids) || bids.length === 0) {
    throw fail("Select at least one player and enter a bid.");
  }

  const playerIds = bids.map((bid) => String(bid.player));

  if (
    playerIds.some((id) => !validId(id)) ||
    new Set(playerIds).size !== playerIds.length
  ) {
    throw fail("Invalid or duplicate player selection.");
  }

  // Validate preference ranks.
  const priorities = bids.map((bid) => Number(bid.priority));

  if (
    priorities.some(
      (priority) => !Number.isSafeInteger(priority) || priority < 1,
    ) ||
    new Set(priorities).size !== priorities.length
  ) {
    throw fail("Each player must have a unique preference rank.");
  }

  const sortedPriorities = [...priorities].sort((a, b) => a - b);

  if (sortedPriorities.some((priority, index) => priority !== index + 1)) {
    throw fail("Preference ranks must be consecutive, starting from 1.");
  }

  const players = await Player.find({
    _id: { $in: playerIds },
    tournament: auction.tournament,
    approvalStatus: "approved",
    auctionStatus: "AVAILABLE",
  });

  if (players.length !== bids.length) {
    throw fail("One or more selected players are no longer available.", 409);
  }

  const playerMap = new Map(
    players.map((player) => [String(player._id), player]),
  );

  const cleanBids = bids.map((bid) => {
    const player = playerMap.get(String(bid.player));

    const limits = getPlayerLimit(auction, player._id, player.category);

    const amount = validateBidAmount(bid.amount, limits);

    // Each bid is an alternative, not a simultaneous purchase.
    // Validate each bid individually, not their combined total.
    if (amount > Number(team.purseRemaining || 0)) {
      throw fail(
        `Your bid for ${player.fullName} exceeds your remaining purse.`,
      );
    }

    return {
      player: player._id,
      amount,
      priority: Number(bid.priority),
    };
  });


  // Atomic lock: prevents simultaneous duplicate submissions.
  const updatedAuction = await Auction.findOneAndUpdate(
    {
      _id: auction._id,
      auctionFormat: "DIRECT_SELECTION",
      "directAuction.status": "SUBMISSION_OPEN",
      "directAuction.submissions.team": { $ne: team._id },
      $or: [
        { "directAuction.submissionDeadline": null },
        { "directAuction.submissionDeadline": { $gt: new Date() } },
      ],
    },
    {
      $push: {
        "directAuction.submissions": {
          team: team._id,
          submittedBy: userId,
          submittedAt: new Date(),
          bids: cleanBids,
        },
      },
    },
    { new: true },
  );

  if (!updatedAuction) {
    throw fail(
      "Submission window closed or your team has already submitted.",
      409,
    );
  }

  return {
    success: true,
    message: "Your sealed bids have been submitted and locked.",
  };
}

/**
 * Organizer closes submissions and moves auction to review.
 */
/**
 * Close sealed-bid submissions and automatically award
 * every player to the team with the highest unique bid.
 *
 * Equal highest bids go to TIE_BREAK.
 * Players without bids remain AVAILABLE.
 */
export async function closeDirectSubmissions(auctionId, userId) {
  const auction = await getAuction(auctionId);

  if (auction.auctionFormat !== "DIRECT_SELECTION") {
    throw fail("This auction is not configured for Direct Selection.", 409);
  }

  if (auction.directAuction.status !== "SUBMISSION_OPEN") {
    throw fail("There is no open submission window.", 409);
  }

  // Lock submissions. Only one request can start allocation.
  const lockedAuction = await Auction.findOneAndUpdate(
    {
      _id: auction._id,
      auctionFormat: "DIRECT_SELECTION",
      "directAuction.status": "SUBMISSION_OPEN",
    },
    {
      $set: {
        "directAuction.status": "REVIEW",
        updatedBy: userId,
      },
    },
    { new: true },
  );

  if (!lockedAuction) {
    throw fail("Submissions have already been closed.", 409);
  }

  const submissions = lockedAuction.directAuction.submissions || [];

  const tournament = await getTournament(lockedAuction);
  const maxSquadSize = getMaxSquadSize(tournament);

  const teams = await getApprovedTeams(lockedAuction);

  const teamMap = new Map(teams.map((team) => [String(team._id), team]));

  // Load existing squad players to enforce one player per category.
  const squadPlayerIds = teams.flatMap((team) =>
    (team.squad || []).map((id) => id),
  );

  const squadPlayers = squadPlayerIds.length
    ? await Player.find({ _id: { $in: squadPlayerIds } })
        .select("_id category")
        .lean()
    : [];

  const squadPlayerMap = new Map(
    squadPlayers.map((player) => [String(player._id), player]),
  );

  // Categories already represented in each team's squad.
  const wonCategories = new Map();

  for (const team of teams) {
    const categories = new Set();

    for (const playerId of team.squad || []) {
      const player = squadPlayerMap.get(String(playerId));

      if (player?.category) {
        categories.add(String(player.category).toUpperCase());
      }
    }

    wonCategories.set(String(team._id), categories);
  }

  // Include any previous awards as well.
  const previousAwards = lockedAuction.directAuction.awards || [];

  const alreadyAwarded = new Set(
    previousAwards.map((award) => String(award.player?._id || award.player)),
  );

  const previousAwardPlayerIds = [...alreadyAwarded];

  const previousAwardPlayers = previousAwardPlayerIds.length
    ? await Player.find({
        _id: { $in: previousAwardPlayerIds },
      })
        .select("_id category")
        .lean()
    : [];

  const previousAwardPlayerMap = new Map(
    previousAwardPlayers.map((player) => [String(player._id), player]),
  );

  for (const award of previousAwards) {
    const teamId = String(award.team?._id || award.team);
    const playerId = String(award.player?._id || award.player);

    const player = previousAwardPlayerMap.get(playerId);

    if (player?.category && wonCategories.has(teamId)) {
      wonCategories.get(teamId).add(String(player.category).toUpperCase());
    }
  }

  // Flatten all sealed bids.
  const allBids = [];

  for (const submission of submissions) {
    const teamId = String(submission.team?._id || submission.team);

    for (const bid of submission.bids || []) {
      allBids.push({
        teamId,
        playerId: String(bid.player?._id || bid.player),
        amount: Number(bid.amount),
        priority: Number(bid.priority || 1),
      });
    }
  }

  const maxPriority = Math.max(0, ...allBids.map((bid) => bid.priority));

  const awarded = [];
  const failedAwards = [];
  const processedPlayers = new Set(alreadyAwarded);

  /*
   * Process preference 1 for every team,
   * then preference 2, preference 3, etc.
   *
   * No second bidding round is created.
   */
  for (let priority = 1; priority <= maxPriority; priority++) {
    const priorityBids = allBids.filter((bid) => bid.priority === priority);

    // Group this preference level by player.
    const bidsByPlayer = new Map();

    for (const bid of priorityBids) {
      if (!bidsByPlayer.has(bid.playerId)) {
        bidsByPlayer.set(bid.playerId, []);
      }

      bidsByPlayer.get(bid.playerId).push(bid);
    }

    for (const [playerId, playerBids] of bidsByPlayer) {
      if (processedPlayers.has(playerId)) continue;

      const player = await Player.findOne({
        _id: playerId,
        tournament: lockedAuction.tournament,
        approvalStatus: "approved",
        auctionStatus: "AVAILABLE",
      });

      if (!player) {
        processedPlayers.add(playerId);
        continue;
      }

      const category = String(player.category || "").toUpperCase();

      // Only teams still eligible in this category can compete.
      const eligibleBids = [];

      for (const bid of playerBids) {
        const team = teamMap.get(bid.teamId);

        if (!team) continue;

        const teamCategories = wonCategories.get(bid.teamId) || new Set();

        // A team can win only one player in each category.
        if (teamCategories.has(category)) continue;

        const freshTeam = await Team.findOne({
          _id: bid.teamId,
          organization: lockedAuction.organization,
          tournament: lockedAuction.tournament,
          approvalStatus: "approved",
        }).select("name purseRemaining squad");

        if (!freshTeam) continue;

        if ((freshTeam.squad || []).length >= maxSquadSize) {
          continue;
        }

        if (Number(freshTeam.purseRemaining || 0) < bid.amount) {
          continue;
        }

        eligibleBids.push({
          ...bid,
          team: freshTeam,
          squadSize: (freshTeam.squad || []).length,
        });
      }

      if (!eligibleBids.length) continue;

      /*
       * One-shot tie resolution:
       * 1. Highest bid
       * 2. Lowest current squad size
       * 3. Lexicographically lowest team ID
       */
      eligibleBids.sort((a, b) => {
        if (b.amount !== a.amount) {
          return b.amount - a.amount;
        }

        if (a.squadSize !== b.squadSize) {
          return a.squadSize - b.squadSize;
        }

        return a.teamId.localeCompare(b.teamId);
      });

      // Try candidates in tie-break order.
      // If the first candidate becomes ineligible due to a concurrent
      // update, attempt the next valid candidate.
      for (const candidate of eligibleBids) {
        try {
          const result = await awardDirectPlayer({
            auctionId,
            playerId,
            teamId: candidate.teamId,
            userId,
            amountOverride: candidate.amount,
            remarks: `Smart allocation: preference ${priority}`,
          });

          awarded.push({
            player: result.player,
            team: result.team,
            amount: result.amount,
            priority,
          });

          processedPlayers.add(playerId);

          // Refresh category eligibility for this team.
          wonCategories.get(candidate.teamId).add(category);

          break;
        } catch (error) {
          failedAwards.push({
            player: playerId,
            team: candidate.teamId,
            amount: candidate.amount,
            priority,
            reason: error.message,
          });

          // If another process sold this player, stop trying candidates.
          const currentPlayer =
            await Player.findById(playerId).select("auctionStatus");

          if (!currentPlayer || currentPlayer.auctionStatus !== "AVAILABLE") {
            processedPlayers.add(playerId);
            break;
          }
        }
      }
    }
  }

  // No second tie-break round. No pending ties.
  await Auction.findByIdAndUpdate(auctionId, {
    $set: {
      "directAuction.status": "COMPLETED",
      "directAuction.ties": [],
      updatedBy: userId,
    },
  });

  const snapshot = await getDirectSelectionSnapshot(auctionId, {
    _id: userId,
    role: "org_admin",
  });

  return {
    ...snapshot,
    autoAwarded: awarded,
    autoAwardedCount: awarded.length,
    ties: [],
    tieCount: 0,
    failedAwards,
    failedAwardCount: failedAwards.length,
    message: `Smart allocation completed. ${awarded.length} player(s) awarded automatically.`,
  };
}

/**
 * Organizer manually awards a player to a team.
 */
export async function awardDirectPlayer({
  auctionId,
  playerId,
  teamId,
  userId,
  remarks = "",
  amountOverride = null,
}) {
  const auction = await getAuction(auctionId);

  assertCanAward(auction);

  if (!validId(playerId) || !validId(teamId)) {
    throw fail("Invalid player or team ID.");
  }

  const player = await getAvailablePlayer(auction, playerId);
  const team = await Team.findOne({
    _id: teamId,
    organization: auction.organization,
    tournament: auction.tournament,
    approvalStatus: "approved",
  });

  if (!team) {
    throw fail("Approved team not found.", 404);
  }

  const tournament = await getTournament(auction);
  const maxSquadSize = Math.min(13, Number(tournament.squadSize || 13));

  if ((team.squad || []).length >= maxSquadSize) {
    throw fail(
      `This team has reached its maximum squad size of ${maxSquadSize}.`,
      409,
    );
  }

  const matchingBids = auction.directAuction.submissions
    .filter((submission) =>
      submission.bids.some((bid) => sameId(bid.player, playerId)),
    )
    .map((submission) => {
      const bid = submission.bids.find((item) => sameId(item.player, playerId));

      return {
        team: submission.team,
        amount: bid.amount,
      };
    });

  const winningBid = matchingBids.find((bid) => sameId(bid.team, teamId));

  if (!winningBid && amountOverride === null) {
    throw fail("This team did not submit a bid for this player.", 409);
  }

  const amount = Number(
    amountOverride !== null ? amountOverride : winningBid.amount,
  );

  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw fail("Invalid award amount.");
  }

  const limits = getPlayerLimit(auction, player._id, player.category);

  validateBidAmount(amount, limits);
  if (Number(team.purseRemaining || 0) < amount) {
    throw fail("The team's remaining purse is insufficient.", 409);
  }

  if (
    auction.directAuction.awards.some((award) => sameId(award.player, playerId))
  ) {
    throw fail("This player has already been awarded.", 409);
  }

  // Claim player first. This prevents two organizers from awarding
  // the same player simultaneously.
  const claimedPlayer = await Player.findOneAndUpdate(
    {
      _id: playerId,
      tournament: auction.tournament,
      approvalStatus: "approved",
      auctionStatus: "AVAILABLE",
    },
    {
      $set: {
        auctionStatus: "SOLD",
        soldTo: team._id,
        soldPrice: amount,
      },
    },
    { new: true },
  );

  if (!claimedPlayer) {
    throw fail("This player has already been selected.", 409);
  }

  // Atomically enforce the purse and 13-player cap.
  const updatedTeam = await Team.findOneAndUpdate(
    {
      _id: team._id,
      organization: auction.organization,
      tournament: auction.tournament,
      approvalStatus: "approved",
      purseRemaining: { $gte: amount },
      $expr: {
        $lt: [{ $size: { $ifNull: ["$squad", []] } }, maxSquadSize],
      },
    },
    {
      $inc: { purseRemaining: -amount },
      $addToSet: { squad: player._id },
    },
    { new: true },
  );

  if (!updatedTeam) {
    await Player.updateOne(
      {
        _id: player._id,
        auctionStatus: "SOLD",
        soldTo: team._id,
      },
      {
        $set: {
          auctionStatus: "AVAILABLE",
          soldTo: null,
          soldPrice: 0,
        },
      },
    );

    throw fail(
      "Team purse or squad capacity changed. Refresh and try again.",
      409,
    );
  }

  try {
    auction.directAuction.awards.push({
      player: player._id,
      team: team._id,
      amount,
      round: auction.directAuction.currentRound || 1,
      awardedAt: new Date(),
    });

    auction.updatedBy = userId;

    await auction.save();
  } catch (error) {
    // Compensate if the auction record cannot be saved.
    await Team.updateOne(
      { _id: team._id },
      {
        $pull: { squad: player._id },
        $inc: { purseRemaining: amount },
      },
    );

    await Player.updateOne(
      { _id: player._id, soldTo: team._id },
      {
        $set: {
          auctionStatus: "AVAILABLE",
          soldTo: null,
          soldPrice: 0,
        },
      },
    );

    throw error;
  }

  return {
    success: true,
    message: "Player awarded successfully.",
    player: claimedPlayer,
    team: updatedTeam,
    amount,
  };
}

async function syncDirectAuctionSchedule(auction) {
  if (
    auction.auctionFormat !== "DIRECT_SELECTION" ||
    auction.directAuction?.status !== "DRAFT"
  ) {
    return auction;
  }

  const scheduledAt = auction.scheduledAt;

  if (!scheduledAt || new Date(scheduledAt).getTime() > Date.now()) {
    return auction;
  }

  // Atomic transition: only one request needs to open submissions.
  const updated = await Auction.findOneAndUpdate(
    {
      _id: auction._id,
      auctionFormat: "DIRECT_SELECTION",
      "directAuction.status": "DRAFT",
      scheduledAt: { $lte: new Date() },
    },
    {
      $set: {
        "directAuction.status": "SUBMISSION_OPEN",
      },
    },
    { new: true },
  );

  return updated || Auction.findById(auction._id);
}

// Get one tie record from an auction.
function getDirectTie(auction, tieId) {
  if (!validId(tieId)) {
    throw fail("Invalid tie-break ID.");
  }

  const tie = auction.directAuction.ties.id(tieId);

  if (!tie) {
    throw fail("Tie-break record not found.", 404);
  }

  return tie;
}

// Admin: start the next round for one tied player.
export async function startDirectTieBreak({
  auctionId,
  tieId,
  userId,
  amount,
}) {
  const auction = await getAuction(auctionId);

  if (auction.auctionFormat !== "DIRECT_SELECTION") {
    throw fail("Invalid auction format.", 409);
  }

  const tie = getDirectTie(auction, tieId);

  if (tie.status === "RESOLVED") {
    throw fail("This tie-break has already been resolved.", 409);
  }

  const previousRound = tie.tieBreakRounds?.at(-1);

  if (previousRound?.status === "OPEN") {
    throw fail("The current tie-break round is already open.", 409);
  }

  if (previousRound && previousRound.status !== "CLOSED") {
    throw fail("Close the previous round first.", 409);
  }

  if (!tie.eligibleTeams?.length) {
    throw fail("No eligible teams are available.", 409);
  }

  const nextRound = (tie.tieBreakRounds?.length || 0) + 1;

  tie.tieBreakRounds.push({
    round: nextRound,
    status: "OPEN",
    amount,
    bids: [],
    startedAt: new Date(),
  });

  tie.status = "IN_PROGRESS";
  auction.directAuction.status = "TIE_BREAK";
  auction.updatedBy = userId;

  await auction.save();

  return getDirectSelectionSnapshot(auctionId, {
    _id: userId,
    role: "org_admin",
  });
}

// Team owner: submit one sealed bid for this player.
export async function submitDirectTieBreakBid({
  auctionId,
  tieId,
  teamId,
  amount,
  userId,
}) {
  const auction = await getAuction(auctionId);

  if (auction.directAuction.status !== "TIE_BREAK") {
    throw fail("Tie-break bidding is not active.", 409);
  }

  const tie = getDirectTie(auction, tieId);
  const round = tie.tieBreakRounds?.at(-1);

  if (!round || round.status !== "OPEN") {
    throw fail("This tie-break round is not open.", 409);
  }

  const eligible = tie.eligibleTeams.some((id) => sameId(id, teamId));

  if (!eligible) {
    throw fail("Your team is not eligible for this tie-break.", 403);
  }

  const team = await getTeamForOwner(auction, teamId, userId);

  if (round.bids.some((bid) => sameId(bid.team, teamId))) {
    throw fail("Your team has already submitted a bid.", 409);
  }

  const player = await Player.findOne({
    _id: tie.player,
    tournament: auction.tournament,
  });

  if (!player) {
    throw fail("Tied player not found.", 404);
  }

  const limits = getPlayerLimit(auction, player._id, player.category);

  const bidAmount = validateBidAmount(amount, limits);

  const previousHighest = Math.max(
    Number(tie.amount || 0),
    ...(round.bids || []).map((bid) => Number(bid.amount)),
  );

  if (bidAmount <= previousHighest) {
    throw fail(`Your bid must be greater than ₹${previousHighest}.`);
  }

  if (Number(team.purseRemaining || 0) < bidAmount) {
    throw fail("Insufficient remaining team purse.", 409);
  }

  const tournament = await getTournament(auction);
  const maxSquadSize = getMaxSquadSize(tournament);

  if ((team.squad || []).length >= maxSquadSize) {
    throw fail("Your team squad is full.", 409);
  }

  round.bids.push({
    team: team._id,
    amount: bidAmount,
    submittedAt: new Date(),
  });

  await auction.save();

  return {
    success: true,
    message: "Tie-break bid submitted and locked.",
  };
}

// Admin: close the current sealed-bid round.
export async function closeDirectTieBreak({ auctionId, tieId, userId }) {
  const auction = await getAuction(auctionId);
  const tie = getDirectTie(auction, tieId);
  const round = tie.tieBreakRounds?.at(-1);

  if (!round || round.status !== "OPEN") {
    throw fail("No open tie-break round found.", 409);
  }

  if (!round.bids.length) {
    throw fail("No bids have been submitted.", 409);
  }

  round.status = "CLOSED";
  round.closedAt = new Date();

  auction.updatedBy = userId;

  await auction.save();

  return {
    success: true,
    message: "Tie-break submissions closed.",
    auction: await Auction.findById(auctionId)
      // Tie-break players and eligible teams
      .populate(
        "directAuction.ties.player",
        "fullName category role photo battingStyle bowlingStyle",
      )
      .populate(
        "directAuction.ties.eligibleTeams",
        "name logo purseRemaining squad",
      )
      .populate("directAuction.ties.bids.team", "name logo purseRemaining")
      .populate(
        "directAuction.ties.tieBreakRounds.bids.team",
        "name logo purseRemaining",
      )
      .populate("directAuction.ties.resolvedTeam", "name logo"),
  };
}

// Admin: resolve a closed round.
// A unique highest bid wins; equal highest bids create another round.
export async function resolveDirectTieBreak({ auctionId, tieId, userId }) {
  const auction = await getAuction(auctionId);
  const tie = getDirectTie(auction, tieId);
  const round = tie.tieBreakRounds?.at(-1);

  if (!round || round.status !== "CLOSED") {
    throw fail("Close the tie-break round before resolving it.", 409);
  }

  if (!round.bids.length) {
    throw fail("No bids available to resolve.", 409);
  }

  const highestAmount = Math.max(
    ...round.bids.map((bid) => Number(bid.amount)),
  );

  const highestBids = round.bids.filter(
    (bid) => Number(bid.amount) === highestAmount,
  );

  // Another equal highest bid: narrow eligibility and repeat.
  if (highestBids.length > 1) {
    tie.eligibleTeams = highestBids.map((bid) => bid.team);
    tie.amount = highestAmount;
    tie.status = "PENDING";

    await auction.save();

    return {
      success: true,
      resolved: false,
      message: "Another tie-break round is required.",
      tie,
    };
  }

  const winner = highestBids[0];

  // Award using the tie-break bid rather than the original sealed bid.
  const result = await awardDirectPlayer({
    auctionId,
    playerId: tie.player,
    teamId: winner.team,
    userId,
    remarks: "Awarded through tie-break round.",
    amountOverride: highestAmount,
  });

  // Re-fetch after awardDirectPlayer saves the auction.
  const updatedAuction = await Auction.findById(auctionId);
  const updatedTie = getDirectTie(updatedAuction, tieId);

  updatedTie.status = "RESOLVED";
  updatedTie.resolvedTeam = winner.team;
  updatedTie.resolvedAmount = highestAmount;

  const allResolved = updatedAuction.directAuction.ties.every(
    (item) => item.status === "RESOLVED",
  );

  if (allResolved) {
    updatedAuction.directAuction.status = "COMPLETED";
  }

  updatedAuction.updatedBy = userId;
  await updatedAuction.save();

  return {
    success: true,
    resolved: true,
    message: "Tie-break winner awarded successfully.",
    player: result.player,
    team: result.team,
    amount: highestAmount,
    auction: await Auction.findById(auctionId)
      .populate("directAuction.ties.player", "fullName category role photo")
      .populate("directAuction.ties.eligibleTeams", "name logo purseRemaining")
      .populate("directAuction.ties.resolvedTeam", "name logo")
      .populate("directAuction.ties.tieBreakRounds.bids.team", "name")
      .populate("directAuction.awards.player", "fullName category role photo")
      .populate("directAuction.awards.team", "name logo"),
  };
}
