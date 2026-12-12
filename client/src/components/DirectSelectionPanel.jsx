import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { directAuctionService } from "../services/auctionFormatService";

const CATEGORY_DEFAULTS = {
  ICONIC: { min: 5000, max: 15000 },
  A: { min: 3000, max: 10000 },
  B: { min: 2000, max: 7000 },
  C: { min: 1000, max: 5000 },
  D: { min: 500, max: 3000 },
};

const DEFAULT_CATEGORY_QUOTAS = {
  ICONIC: 1,
  A: 3,
  B: 3,
  C: 3,
  D: 3,
};

const CATEGORY_ORDER = ["ICONIC", "A", "B", "C", "D"];

const money = (value) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

const idOf = (value) => String(value?._id || value?.id || value || "");

const getLimits = (player, direct) => {
  const category = String(player?.category || "").toUpperCase();
  const defaults = CATEGORY_DEFAULTS[category] || { min: 500, max: 3000 };
  const categoryLimits = direct?.categoryLimits?.[category] || {};
  const playerLimits =
    (direct?.playerBidLimits || []).find(
      (item) => idOf(item.player) === idOf(player),
    ) || {};

  return {
    min: Number(playerLimits.min ?? categoryLimits.min ?? defaults.min),
    max: Number(playerLimits.max ?? categoryLimits.max ?? defaults.max),
  };
};

const roleLabel = (player) =>
  player?.role || player?.playingRole || player?.playerRole || "Player";

const roleGroup = (player) => {
  const role = String(roleLabel(player)).toUpperCase();
  if (role.includes("ALL")) return "ALL-ROUNDER";
  if (role.includes("WICKET") || role.includes("KEEPER") || role === "WK")
    return "WICKETKEEPER";
  if (role.includes("BOWL")) return "BOWLER";
  if (role.includes("BAT")) return "BATSMAN";
  return "OTHER";
};

const roleIcon = (player) => {
  const role = String(roleLabel(player)).toUpperCase();
  if (role.includes("BOWL")) return "🎯";
  if (role.includes("ALL")) return "⚡";
  if (role.includes("BAT")) return "🏏";
  if (role.includes("WICKET")) return "🧤";
  return "🏏";
};

export default function DirectSelectionPanel({
  auctionId,
  formatState,
  players = [],
  teams = [],
  selectedTeam,
  isTeamOwner,
  canOperate,
  onRefresh,
}) {
  const [bidAmounts, setBidAmounts] = useState({});
  const [selectedPlayers, setSelectedPlayers] = useState([]);
  const [activePlayerId, setActivePlayerId] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ICONIC");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [visiblePlayerCount, setVisiblePlayerCount] = useState(6);
  const [busy, setBusy] = useState(false);
  const [draftLoadedFor, setDraftLoadedFor] = useState(null);
  const [playerModal, setPlayerModal] = useState(null);

  const direct = formatState?.auction?.directAuction || {};
  const status = direct.status || "DRAFT";
  const submissions = direct.submissions || [];
  const awards = direct.awards || [];
  const mySubmission = submissions.find(
    (submission) => idOf(submission.team) === idOf(selectedTeam),
  );

  const auction = formatState?.auction || {};
  const scheduledAt = auction.scheduledAt
    ? new Date(auction.scheduledAt)
    : null;
  const isScheduled = Boolean(scheduledAt && scheduledAt > new Date());
  const canSubmit =
    status === "SUBMISSION_OPEN" && !mySubmission && !isScheduled;

  const teamId = idOf(selectedTeam);
  const draftStorageKey =
    auctionId && teamId ? `direct-auction-draft:${auctionId}:${teamId}` : null;

  // Restore a team's unsent preferences when they return to this screen.
  useEffect(() => {
    if (!draftStorageKey) {
      setSelectedPlayers([]);
      setBidAmounts({});
      setActivePlayerId("");
      setDraftLoadedFor(null);
      return;
    }

    setDraftLoadedFor(null);
    try {
      const saved = window.localStorage.getItem(draftStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        setSelectedPlayers(
          Array.isArray(parsed.selectedPlayers) ? parsed.selectedPlayers : [],
        );
        setBidAmounts(parsed.bidAmounts || {});
      } else {
        setSelectedPlayers([]);
        setBidAmounts({});
      }
    } catch (error) {
      console.error("Unable to restore auction preferences:", error);
      setSelectedPlayers([]);
      setBidAmounts({});
    }
    setDraftLoadedFor(draftStorageKey);
  }, [draftStorageKey]);

  useEffect(() => {
    if (!draftStorageKey || draftLoadedFor !== draftStorageKey) return;
    if (mySubmission) {
      window.localStorage.removeItem(draftStorageKey);
      return;
    }
    try {
      window.localStorage.setItem(
        draftStorageKey,
        JSON.stringify({ selectedPlayers, bidAmounts }),
      );
    } catch (error) {
      console.error("Unable to save auction preferences:", error);
    }
  }, [
    draftStorageKey,
    draftLoadedFor,
    selectedPlayers,
    bidAmounts,
    mySubmission,
  ]);

  const categories = useMemo(() => {
    const found = new Set(
      players
        .map((player) => String(player.category || "").toUpperCase())
        .filter(Boolean),
    );
    const preferredOrder = ["ICONIC", "A", "B", "C", "D"];
    return [
      ...preferredOrder.filter((category) => found.has(category)),
      ...[...found]
        .filter((category) => !preferredOrder.includes(category))
        .sort(),
    ];
  }, [players]);

  // Keep the screen focused on one player category at a time.
  const activeCategory = categories.includes(categoryFilter)
    ? categoryFilter
    : categories[0] || "ALL";

  const categoryPlayers = useMemo(
    () =>
      players.filter(
        (player) =>
          String(player.category || "").toUpperCase() === activeCategory,
      ),
    [players, activeCategory],
  );

  const availableRoles = useMemo(() => {
    const roleOrder = [
      "BATSMAN",
      "BOWLER",
      "ALL-ROUNDER",
      "WICKETKEEPER",
      "OTHER",
    ];
    const found = new Set(categoryPlayers.map(roleGroup));
    return roleOrder.filter((role) => found.has(role));
  }, [categoryPlayers]);

  const filteredPlayers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return categoryPlayers.filter((player) => {
      const matchesRole =
        roleFilter === "ALL" || roleGroup(player) === roleFilter;
      const searchable = [
        player.fullName,
        roleLabel(player),
        player.battingStyle || player.batting,
        player.bowlingStyle || player.bowling,
        player.city,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return matchesRole && (!query || searchable.includes(query));
    });
  }, [categoryPlayers, search, roleFilter]);

  useEffect(() => {
    setVisiblePlayerCount(6);
  }, [activeCategory, roleFilter, search]);

  const selectedPlayerObjects = selectedPlayers
    .map((playerId) => players.find((player) => idOf(player) === playerId))
    .filter(Boolean);
  const activePlayer =
    players.find((player) => idOf(player) === activePlayerId) ||
    selectedPlayerObjects[0] ||
    null;
  const remainingPurse = Number(selectedTeam?.purseRemaining || 0);
  const currentSquadCount = Array.isArray(selectedTeam?.squad)
    ? selectedTeam.squad.length
    : 0;
  const remainingSlots = Math.max(0, 13 - currentSquadCount);
  const awardedPlayerIds = new Set(awards.map((award) => idOf(award.player)));
  const categoryQuotas = {
    ...DEFAULT_CATEGORY_QUOTAS,
    ...(direct.categoryQuotas || {}),
  };

  const getPlayerCategory = (player) =>
    String(player?.category || "").toUpperCase();

  const getCategoryStats = (category) => {
    const available = players.filter(
      (player) =>
        getPlayerCategory(player) === category &&
        !awardedPlayerIds.has(idOf(player)),
    ).length;

    const selected = selectedPlayers.filter((playerId) => {
      const player = players.find((item) => idOf(item) === playerId);
      return getPlayerCategory(player) === category;
    }).length;

    const won = (selectedTeam?.squad || []).filter((item) => {
      const player = players.find((player) => idOf(player) === idOf(item));
      return getPlayerCategory(player) === category;
    }).length;

    const required = Number(categoryQuotas[category] || 0);

    return {
      available,
      selected,
      won,
      required,
      remaining: Math.max(0, required - won),
      missingPreferences: Math.max(0, required - won - selected),
    };
  };
  const runAction = async (action, successMessage) => {
    const toastId = toast.loading("Please wait...");
    setBusy(true);
    try {
      const result = await action();
      await onRefresh?.();
      toast.success(successMessage, { id: toastId });
      return result ?? true;
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Unable to complete this action.",
        { id: toastId },
      );
      return null;
    } finally {
      setBusy(false);
    }
  };

  const togglePlayer = (playerId) => {
    setSelectedPlayers((current) => {
      if (current.includes(playerId)) {
        const next = current.filter((id) => id !== playerId);
        if (activePlayerId === playerId) setActivePlayerId(next[0] || "");
        return next;
      }
      setActivePlayerId(playerId);
      return [...current, playerId];
    });
  };

  const movePreference = (playerId, direction) => {
    setSelectedPlayers((current) => {
      const index = current.indexOf(playerId);
      const nextIndex = index + direction;
      if (index < 0 || nextIndex < 0 || nextIndex >= current.length)
        return current;
      const next = [...current];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next;
    });
  };

  const updateBid = (playerId, value) => {
    setBidAmounts((current) => ({ ...current, [playerId]: value }));
  };

  const submitPreferences = async () => {
    if (!selectedTeam) return toast.error("Select your approved team first.");
    if (!selectedPlayers.length)
      return toast.error("Choose at least one player.");

    // These are alternative preferences, not players already added to the squad.
    // Existing roster constraints can still be checked before submission.
    const squadIds = Array.isArray(selectedTeam?.squad)
      ? selectedTeam.squad.map((item) => idOf(item))
      : [];
    if (squadIds.length >= 13) {
      return toast.error(
        "Your squad already has 13 players. No more preferences can be submitted.",
      );
    }
    if (new Set(selectedPlayers).size !== selectedPlayers.length) {
      return toast.error(
        "A player can only appear once in your preference list.",
      );
    }
    if (selectedPlayers.some((playerId) => awardedPlayerIds.has(playerId))) {
      return toast.error(
        "Your preference list contains a player who has already been awarded.",
      );
    }

    const existingIconic = squadIds.some((squadId) => {
      const rosterPlayer = players.find((player) => idOf(player) === squadId);
      return String(rosterPlayer?.category || "").toUpperCase() === "ICONIC";
    });
    if (
      existingIconic &&
      selectedPlayers.some((playerId) => {
        const player = players.find((item) => idOf(item) === playerId);
        return String(player?.category || "").toUpperCase() === "ICONIC";
      })
    ) {
      return toast.error(
        "Your team already has an ICONIC player. The one-ICONIC-per-team rule prevents another ICONIC selection.",
      );
    }

    const bids = selectedPlayers.map((playerId, index) => ({
      player: playerId,
      amount: Number(bidAmounts[playerId]),
      priority: index + 1,
    }));

    const invalid = bids.some((bid) => {
      const player = players.find((item) => idOf(item) === bid.player);
      if (!player) return true;
      const { min, max } = getLimits(player, direct);
      return (
        !Number.isInteger(bid.amount) ||
        bid.amount < min ||
        bid.amount > max ||
        bid.amount > remainingPurse
      );
    });
    if (invalid) {
      return toast.error(
        "Check every bid: it must be a whole amount within the player's bid range and your remaining purse.",
      );
    }

    const confirmed = window.confirm(
      `Submit ${bids.length} ranked player preferences? Your list will be locked after submission. These are alternative choices, not cumulative bids.`,
    );
    if (!confirmed) return;

    const result = await runAction(
      () => directAuctionService.submitBids(auctionId, teamId, bids),
      "Your ranked preferences have been submitted and locked.",
    );
    if (result) {
      window.localStorage.removeItem(draftStorageKey);
      setSelectedPlayers([]);
      setBidAmounts({});
      setActivePlayerId("");
    }
  };

  const closeAndAllocate = async () => {
    if (
      !window.confirm(
        "Close submissions and run the one-time automatic allocation? No further bidding round will be opened.",
      )
    )
      return;
    await runAction(
      () => directAuctionService.closeSubmissions(auctionId),
      "Submissions closed and allocation processed.",
    );
  };

  const statusLabel = String(status).replaceAll("_", " ");
  const isEditable = canSubmit && Boolean(selectedTeam);

  return (
    <div
      className={`mx-auto w-full max-w-screen-2xl space-y-3 py-2 text-white sm:space-y-5 sm:py-4 sm:px-4 lg:px-6 ${canSubmit ? "pb-28 sm:pb-4" : ""}`}
    >
      {/* Header */}
      {/* <section className="rounded-xl border border-lime/20 bg-panel p-3 sm:rounded-2xl sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-lime">
              Smart player allocation
            </p>
            <h2 className="mt-1 text-xl font-black sm:text-2xl">
              {statusLabel}
            </h2>
          </div>
          <span
            className={`rounded-full px-3 py-2 text-xs font-bold ${status === "SUBMISSION_OPEN" ? "bg-emerald-500/10 text-emerald-300" : "bg-white/10 text-white/70"}`}
          >
            {status === "SUBMISSION_OPEN" ? "Preferences open" : statusLabel}
          </span>
        </div>
        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-white/55 sm:text-sm">
          Choose players, enter your maximum bid for each, and arrange them by
          preference. Preference 1 is considered first. Your bids are sealed and
          are not added together.
        </p>
      </section> */}

      {/* Organizer controls */}
      {canOperate && (
        <section className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-panel p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div>
            <h3 className="font-black">Organizer</h3>
            <p className="mt-1 text-sm text-white/50">
              {status === "SUBMISSION_OPEN"
                ? "Teams are submitting their ranked preferences. Close submissions when ready to run allocation."
                : status === "COMPLETED"
                  ? "The allocation is complete. Review the final awards below."
                  : `Current auction status: ${statusLabel}`}
            </p>
            {scheduledAt && (
              <p className="mt-1 text-xs text-white/40">
                Scheduled: {scheduledAt.toLocaleString()}
              </p>
            )}
          </div>
          {status === "SUBMISSION_OPEN" && (
            <button
              type="button"
              disabled={busy}
              onClick={closeAndAllocate}
              className="rounded-xl bg-amber-400 px-5 py-3 text-sm font-black text-pitch transition hover:brightness-110 disabled:opacity-50"
            >
              {busy ? "PROCESSING..." : "Close Submissions & Run Allocation"}
            </button>
          )}
        </section>
      )}

      {/* Team owner selection experience */}
      {isTeamOwner && (
        <section className="rounded-2xl border border-lime/20 bg-panel p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xl font-black">Choose your players</h3>
              <p className="mt-1 text-sm text-white/50">
                {selectedTeam?.name || "Select your approved team"}
              </p>
              {/* <div className="rounded-xl bg-pitch px-4 py-2 text-right">
              <p className="text-[11px] uppercase tracking-wide text-white/45">
                Available purse
              </p>
              <p className="text-xl font-black text-lime">
                {money(remainingPurse)}
              </p>
            </div> */}
            </div>
          </div>

          {!selectedTeam && (
            <p className="mb-4 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-200">
              Select your approved team to create preferences.
            </p>
          )}
          {mySubmission ? (
            <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-4">
              <p className="font-bold text-emerald-300">
                Your preferences are submitted and locked.
              </p>
              <p className="mt-1 text-sm text-white/55">
                The organizer will close submissions and run the automatic
                allocation.
              </p>
              <div className="mt-3 space-y-2">
                {[...(mySubmission.bids || [])]
                  .sort(
                    (a, b) =>
                      Number(a.priority || 999) - Number(b.priority || 999),
                  )
                  .map((bid, index) => (
                    <div
                      key={`${idOf(bid.player)}-${index}`}
                      className="flex items-center justify-between rounded-lg bg-black/15 px-3 py-2 text-sm"
                    >
                      <span>
                        <span className="mr-2 text-lime">
                          #{bid.priority || index + 1}
                        </span>
                        {bid.player?.fullName || "Player"}
                      </span>
                      <strong>{money(bid.amount)}</strong>
                    </div>
                  ))}
              </div>
            </div>
          ) : (
            <>
              {!canSubmit && (
                <div className="mb-4 rounded-xl bg-white/5 p-3 text-sm text-white/55">
                  {isScheduled && status === "DRAFT"
                    ? `Preferences open at ${scheduledAt.toLocaleString()}.`
                    : status === "DRAFT"
                      ? "Preferences are not open yet."
                      : "Preference submission is currently closed."}
                </div>
              )}

              <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)] sm:gap-4">
                {/* Player cards */}
                <div className="min-w-0">
                  {/* Auction-style selection: category -> role -> player */}
                  <div className="rounded-2xl border border-white/10 bg-pitch p-3 sm:p-4">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-lime">
                          Player draft room
                        </p>
                        <h4 className="mt-1 text-base font-black sm:text-lg">
                          Choose a category
                        </h4>
                      </div>
                      <span className="rounded-full bg-white/5 px-3 py-1 text-[11px] text-white/55">
                        {selectedPlayers.length} shortlisted
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {categories.map((category) => {
                        const stats = getCategoryStats(category);
                        const active = activeCategory === category;

                        return (
                          <button
                            key={category}
                            type="button"
                            onClick={() => {
                              setCategoryFilter(category);
                              setRoleFilter("ALL");
                              setActivePlayerId("");
                              setSearch("");
                              setPlayerModal(null);
                            }}
                            className={`rounded-xl border p-3 text-left transition ${
                              active
                                ? "border-lime bg-lime text-pitch"
                                : "border-white/10 bg-white/[0.03] text-white"
                            }`}
                          >
                            <span className="block text-sm font-black">
                              {category}
                            </span>

                            <span className="mt-2 block text-[10px] opacity-70">
                              Available: {stats.available}
                            </span>

                            <span className="mt-1 block text-[10px] font-bold">
                              Required: {stats.remaining}
                            </span>

                            <span className="mt-1 block text-[10px] font-bold">
                              Selected: {stats.selected}
                            </span>

                            <span className="mt-2 block text-[10px] font-black">
                              Won: {stats.won}/{stats.required}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-widest text-white/35">
                          Step 2
                        </p>
                        <h4 className="mt-1 text-sm font-black">
                          Choose playing role
                        </h4>
                      </div>
                      {/* <span className="text-xs text-white/40">
                        {categoryPlayers.length} in {activeCategory}
                      </span> */}
                    </div>
                    <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                      {["ALL", ...availableRoles].map((role) => {
                        const count =
                          role === "ALL"
                            ? categoryPlayers.length
                            : categoryPlayers.filter(
                                (player) => roleGroup(player) === role,
                              ).length;
                        const active = roleFilter === role;
                        return (
                          <button
                            key={role}
                            type="button"
                            onClick={() => {
                              setRoleFilter(role);
                              setActivePlayerId("");
                            }}
                            className={`shrink-0 rounded-full border px-3 py-2 text-xs font-bold transition ${active ? "border-lime bg-lime text-pitch" : "border-white/10 bg-white/[0.03] text-white/60"}`}
                          >
                            {role === "ALL" ? "All roles" : role}{" "}
                            <span className="ml-1 opacity-60">{count}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                      <input
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={`Search ${activeCategory} ${roleFilter === "ALL" ? "players" : roleFilter.toLowerCase() + "s"}...`}
                        className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm outline-none focus:border-lime"
                      />
                      {/* <div className="rounded-xl bg-white/[0.04] px-3 py-3 text-xs text-white/55">
                        {filteredPlayers.length} players found
                      </div> */}
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-white/35">
                        Step 3
                      </p>
                      <h4 className="mt-1 font-black">Available players</h4>
                    </div>
                    <span className="text-xs text-white/40">
                      Showing{" "}
                      {Math.min(visiblePlayerCount, filteredPlayers.length)} of{" "}
                      {filteredPlayers.length}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3 sm:gap-3">
                    {filteredPlayers
                      .slice(0, visiblePlayerCount)
                      .map((player) => {
                        const playerId = idOf(player);
                        const preferenceIndex =
                          selectedPlayers.indexOf(playerId);
                        const isSelected = preferenceIndex >= 0;
                        const isAwarded = awardedPlayerIds.has(playerId);
                        const isActive = activePlayerId === playerId;

                        return (
                          <div
                            key={playerId}
                            className={`overflow-hidden rounded-xl border transition ${
                              isActive
                                ? "border-lime bg-lime/10"
                                : isSelected
                                  ? "border-lime/50 bg-lime/[0.04]"
                                  : "border-white/10 bg-pitch"
                            }`}
                          >
                            <button
                              type="button"
                              disabled={busy || isAwarded}
                              onClick={() => {
                                setActivePlayerId(playerId);
                                setPlayerModal(null);
                              }}
                              className="flex w-full min-w-0 items-center gap-3 p-2.5 text-left"
                            >
                              <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-white/5">
                                {player.photo ? (
                                  <img
                                    src={player.photo}
                                    alt={player.fullName || "Player"}
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="grid h-full w-full place-items-center text-2xl">
                                    {roleIcon(player)}
                                  </div>
                                )}
                              </div>

                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-bold">
                                  {player.fullName || "Unnamed player"}
                                </p>
                                <p className="mt-1 truncate text-[11px] text-white/45">
                                  {roleLabel(player)} · {player.category}
                                </p>
                                <p className="mt-1 text-[10px] font-bold text-lime">
                                  {isAwarded
                                    ? "Already allocated"
                                    : isSelected
                                      ? `SHORTLISTED · #${preferenceIndex + 1}`
                                      : "TAP TO SELECT"}
                                </p>
                              </div>

                              {isSelected && (
                                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-lime text-xs font-black text-pitch">
                                  {preferenceIndex + 1}
                                </span>
                              )}
                            </button>

                            {/* Mobile player actions */}
                            {isActive && !isAwarded && (
                              <div className="flex gap-2 border-t border-white/10 p-2 sm:hidden">
                                <button
                                  type="button"
                                  onClick={() => setPlayerModal("details")}
                                  className="flex-1 rounded-lg border border-white/10 bg-white/5 py-2.5 text-xs font-bold"
                                >
                                  <span className="mr-1">👁</span> View Details
                                </button>

                                <button
                                  type="button"
                                  disabled={!isEditable || busy}
                                  onClick={() => setPlayerModal("bid")}
                                  className="flex-1 rounded-lg bg-lime py-2.5 text-xs font-black text-pitch disabled:opacity-40"
                                >
                                  <span className="mr-1">🏏</span>
                                  {isSelected ? "Edit Bid" : "Bid"}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                  {filteredPlayers.length > visiblePlayerCount && (
                    <button
                      type="button"
                      onClick={() =>
                        setVisiblePlayerCount((count) => count + 6)
                      }
                      className="mt-3 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs font-bold text-white/65 hover:border-lime/40"
                    >
                      Load 6 more players
                    </button>
                  )}
                  {!filteredPlayers.length && (
                    <p className="py-10 text-center text-sm text-white/40">
                      No players found in this category and role. Try another
                      role or clear your search.
                    </p>
                  )}
                </div>

                {/* Selected player detail / ranked list */}
                <aside className="hidden min-w-0 space-y-3 sm:block">
                  <div className="rounded-xl border border-white/10 bg-pitch p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-black">Player details</h4>
                      {activePlayer &&
                        selectedPlayers.includes(idOf(activePlayer)) && (
                          <span className="rounded-full bg-lime/10 px-2.5 py-1 text-xs font-bold text-lime">
                            Preference #
                            {selectedPlayers.indexOf(idOf(activePlayer)) + 1}
                          </span>
                        )}
                    </div>
                    {activePlayer ? (
                      <>
                        <div className="mt-3 flex items-center gap-3">
                          {activePlayer.photo ? (
                            <img
                              src={activePlayer.photo}
                              alt={activePlayer.fullName || "Player"}
                              className="h-16 w-16 rounded-xl object-cover"
                            />
                          ) : (
                            <div className="grid h-16 w-16 place-items-center rounded-xl bg-white/10 text-2xl">
                              {roleIcon(activePlayer)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-lg font-black">
                              {activePlayer.fullName}
                            </p>
                            <p className="mt-1 text-sm text-white/50">
                              {roleLabel(activePlayer)} · Category{" "}
                              {activePlayer.category || "N/A"}
                            </p>
                          </div>
                        </div>
                        <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                          <div className="rounded-lg bg-white/5 p-3">
                            <p className="text-white/40">Batting</p>
                            <p className="mt-1 font-semibold">
                              {activePlayer.battingStyle ||
                                activePlayer.batting ||
                                "N/A"}
                            </p>
                          </div>
                          <div className="rounded-lg bg-white/5 p-3">
                            <p className="text-white/40">Bowling</p>
                            <p className="mt-1 font-semibold">
                              {activePlayer.bowlingStyle ||
                                activePlayer.bowling ||
                                "N/A"}
                            </p>
                          </div>
                        </div>
                        {(() => {
                          const playerId = idOf(activePlayer);
                          const selected = selectedPlayers.includes(playerId);
                          const limits = getLimits(activePlayer, direct);
                          return (
                            <>
                              <div className="mt-4 rounded-lg border border-white/10 p-3">
                                <div className="flex justify-between text-xs text-white/45">
                                  <span>Minimum bid</span>
                                  <span>Maximum bid</span>
                                </div>
                                <div className="mt-1 flex justify-between font-bold">
                                  <span>{money(limits.min)}</span>
                                  <span className="text-lime">
                                    {money(limits.max)}
                                  </span>
                                </div>
                                {selected && (
                                  <label className="mt-4 block text-sm font-semibold">
                                    Your sealed bid
                                    <input
                                      type="number"
                                      min={limits.min}
                                      max={limits.max}
                                      step="1"
                                      value={bidAmounts[playerId] || ""}
                                      disabled={!isEditable || busy}
                                      onChange={(event) =>
                                        updateBid(playerId, event.target.value)
                                      }
                                      placeholder={`${limits.min} - ${limits.max}`}
                                      className="mt-2 w-full rounded-lg border border-white/10 bg-panel px-3 py-3 text-base outline-none focus:border-lime disabled:opacity-50"
                                    />
                                    <span className="mt-1 block text-xs font-normal text-white/40">
                                      Enter a whole amount between{" "}
                                      {money(limits.min)} and{" "}
                                      {money(limits.max)}.
                                    </span>
                                  </label>
                                )}
                              </div>
                              <div className="mt-3 flex gap-2">
                                <button
                                  type="button"
                                  disabled={
                                    !isEditable ||
                                    busy ||
                                    awardedPlayerIds.has(playerId)
                                  }
                                  onClick={() => togglePlayer(playerId)}
                                  className={`flex-1 rounded-lg px-3 py-3 text-sm font-black disabled:opacity-40 ${selected ? "border border-red-400/30 bg-red-400/10 text-red-200" : "bg-lime text-pitch"}`}
                                >
                                  {selected
                                    ? "Remove from list"
                                    : "＋ Add to preferences"}
                                </button>
                              </div>
                            </>
                          );
                        })()}
                      </>
                    ) : (
                      <p className="py-8 text-center text-sm text-white/40">
                        Select a player card to view details and add them to
                        your preference list.
                      </p>
                    )}
                  </div>
                  <div className="rounded-xl border border-white/10 bg-pitch p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-black">Your ranked preferences</h4>
                      <span className="text-xs text-white/45">
                        {selectedPlayers.length} players
                      </span>
                    </div>
                    {selectedPlayerObjects.length ? (
                      <div className="mt-3 max-h-64 space-y-2 overflow-y-auto overscroll-contain pr-1">
                        {selectedPlayerObjects.map((player, index) => {
                          const playerId = idOf(player);
                          return (
                            <div
                              key={playerId}
                              className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] p-2"
                            >
                              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-lime/10 text-sm font-black text-lime">
                                {index + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() => setActivePlayerId(playerId)}
                                className="min-w-0 flex-1 text-left"
                              >
                                <p className="truncate text-sm font-bold">
                                  {player.fullName}
                                </p>
                                <p className="text-xs text-white/40">
                                  {money(bidAmounts[playerId])} ·{" "}
                                  {player.category || "N/A"}
                                </p>
                              </button>
                              <div className="flex shrink-0 gap-1">
                                <button
                                  type="button"
                                  title="Move up"
                                  aria-label="Move up"
                                  disabled={!isEditable || busy || index === 0}
                                  onClick={() => movePreference(playerId, -1)}
                                  className="rounded-md bg-white/10 px-2 py-1.5 text-xs disabled:opacity-25"
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  title="Move down"
                                  aria-label="Move down"
                                  disabled={
                                    !isEditable ||
                                    busy ||
                                    index === selectedPlayers.length - 1
                                  }
                                  onClick={() => movePreference(playerId, 1)}
                                  className="rounded-md bg-white/10 px-2 py-1.5 text-xs disabled:opacity-25"
                                >
                                  ↓
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="py-5 text-center text-sm text-white/40">
                        No players selected yet. Add players from the cards.
                      </p>
                    )}
                    <p className="mt-3 rounded-lg bg-lime/5 p-3 text-xs leading-relaxed text-white/55">
                      Preference 1 is checked first, then Preference 2, and so
                      on. These are ranked alternatives, not a guaranteed squad
                      or cumulative spend. The allocation engine must enforce
                      category quotas, maximum one ICONIC player per team,
                      purse, squad size and one award per player.
                    </p>
                  </div>
                </aside>
              </div>

              {canSubmit && (
                <div className="fixed inset-x-0 bottom-0 z-40 flex flex-col gap-2 border-t border-lime/20 bg-panel/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl backdrop-blur sm:static sm:mt-5 sm:flex-row sm:items-center sm:justify-between sm:rounded-xl sm:border sm:bg-pitch sm:p-4 sm:shadow-none sm:backdrop-blur-none">
                  <div className="flex items-center justify-between gap-3 sm:block">
                    <p className="text-sm font-bold">Ready to submit?</p>
                    <p className="mt-1 text-[11px] text-white/45">
                      {selectedPlayers.length} selected · Available purse:{" "}
                      {money(remainingPurse)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={
                      busy ||
                      !selectedTeam ||
                      !selectedPlayers.length ||
                      selectedPlayers.some((playerId) => {
                        const player = players.find(
                          (item) => idOf(item) === playerId,
                        );
                        if (!player) return true;
                        const { min, max } = getLimits(player, direct);
                        const amount = Number(bidAmounts[playerId]);
                        return (
                          !Number.isInteger(amount) ||
                          amount < min ||
                          amount > max ||
                          amount > remainingPurse
                        );
                      })
                    }
                    onClick={submitPreferences}
                    className="w-full rounded-xl bg-lime px-5 py-3.5 text-sm font-black text-pitch transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto sm:px-6"
                  >
                    {busy ? "SUBMITTING..." : "Submit Ranked Preferences"}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Operator-only sealed submissions */}
      {canOperate && (
        <section className="rounded-2xl border border-white/10 bg-panel p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-black">Team submissions</h3>
            <span className="text-xs text-white/45">
              {submissions.length} teams submitted
            </span>
          </div>
          <p className="mt-1 text-xs text-white/45">
            Only organizers can see sealed bid amounts before allocation.
          </p>
          {submissions.length ? (
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {submissions.map((submission, index) => (
                <div
                  key={idOf(submission.team) || index}
                  className="rounded-xl border border-white/10 bg-pitch p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold">
                      {submission.team?.name || "Team"}
                    </p>
                    <span className="text-xs text-white/40">
                      {submission.bids?.length || 0} choices
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-white/35">
                    {submission.submittedAt
                      ? new Date(submission.submittedAt).toLocaleString()
                      : "Submission time unavailable"}
                  </p>
                  <div className="mt-3 space-y-2">
                    {[...(submission.bids || [])]
                      .sort(
                        (a, b) =>
                          Number(a.priority || 999) - Number(b.priority || 999),
                      )
                      .map((bid, bidIndex) => (
                        <div
                          key={`${idOf(bid.player)}-${bidIndex}`}
                          className="flex items-center justify-between gap-2 text-sm"
                        >
                          <span className="min-w-0 truncate text-white/65">
                            <span className="mr-2 text-lime">
                              #{bid.priority || bidIndex + 1}
                            </span>
                            {bid.player?.fullName || "Player"}
                          </span>
                          <strong className="shrink-0 text-lime">
                            {money(bid.amount)}
                          </strong>
                        </div>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-white/40">
              No team submissions yet.
            </p>
          )}
        </section>
      )}

      {/* Final awards */}
      <section className="overflow-hidden rounded-2xl border border-white/10 bg-panel">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-5">
          <div>
            <h3 className="text-base font-black sm:text-lg">
              Allocation Results
            </h3>
            <p className="mt-0.5 text-[11px] text-white/40">
              Players successfully allocated to teams
            </p>
          </div>

          <div className="rounded-xl border border-lime/20 bg-lime/10 px-3 py-2 text-center">
            <p className="text-lg font-black leading-none text-lime">
              {awards.length}
            </p>
            <p className="mt-1 text-[9px] font-bold uppercase tracking-wider text-lime/70">
              Awards
            </p>
          </div>
        </div>

        {awards.length ? (
          <div className="divide-y divide-white/5">
            {awards.map((award, index) => (
              <div
                key={`${idOf(award.player)}-${index}`}
                className="flex items-center gap-3 px-3 py-3 transition hover:bg-white/[0.02] sm:px-5"
              >
                {/* Player image */}
                <div className="relative shrink-0">
                  {award.player?.photo ? (
                    <img
                      src={award.player.photo}
                      alt={award.player?.fullName || "Player"}
                      className="h-12 w-12 rounded-xl border border-white/10 object-cover sm:h-14 sm:w-14"
                    />
                  ) : (
                    <div className="grid h-12 w-12 place-items-center rounded-xl border border-white/10 bg-pitch text-xl sm:h-14 sm:w-14">
                      🏏
                    </div>
                  )}

                  <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full border-2 border-panel bg-emerald-500 text-[9px] font-black text-white">
                    ✓
                  </span>
                </div>

                {/* Player details */}
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="truncate text-sm font-bold text-white sm:text-base">
                      {award.player?.fullName || "Player"}
                    </p>
                    <span className="hidden shrink-0 rounded-md bg-emerald-500/10 px-2 py-0.5 text-[9px] font-black uppercase text-emerald-400 sm:inline-flex">
                      Won
                    </span>
                  </div>

                  <p className="mt-1 truncate text-[11px] text-white/45 sm:text-xs">
                    {award.team?.name || "Winning team"}
                  </p>

                  <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-white/30">
                    {award.player?.category || "Player"}
                  </p>
                </div>

                {/* Winning amount */}
                <div className="shrink-0 text-right">
                  <p className="text-[9px] font-bold uppercase tracking-wider text-white/35">
                    Winning bid
                  </p>
                  <p className="mt-1 text-sm font-black text-lime sm:text-base">
                    {money(award.amount)}
                  </p>
                  <span className="mt-1 inline-flex rounded-md bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-400 sm:hidden">
                    WON
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
            <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-white/5 text-2xl">
              🏆
            </div>
            <p className="text-sm font-bold text-white/70">
              No allocations yet
            </p>
            <p className="mt-1 text-xs text-white/35">
              Awarded players will appear here.
            </p>
          </div>
        )}
      </section>

      {/* Mobile player modals */}
      {playerModal && activePlayer && (
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center bg-black/75 p-3 backdrop-blur-sm sm:hidden"
          onClick={() => setPlayerModal(null)}
        >
          <div
            className="max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-white/10 bg-panel p-4 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-lime">
                  {playerModal === "details"
                    ? "Player profile"
                    : "Sealed bidding"}
                </p>
                <h3 className="mt-1 text-lg font-black">
                  {activePlayer.fullName}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setPlayerModal(null)}
                className="grid h-9 w-9 place-items-center rounded-full bg-white/10 text-lg"
              >
                ×
              </button>
            </div>

            <div className="flex items-center gap-3">
              {activePlayer.photo ? (
                <img
                  src={activePlayer.photo}
                  alt={activePlayer.fullName}
                  className="h-20 w-20 rounded-xl object-cover"
                />
              ) : (
                <div className="grid h-20 w-20 place-items-center rounded-xl bg-white/10 text-3xl">
                  {roleIcon(activePlayer)}
                </div>
              )}

              <div>
                <p className="font-bold">{roleLabel(activePlayer)}</p>
                <p className="mt-1 text-xs text-white/50">
                  Category: {activePlayer.category || "N/A"}
                </p>
                <p className="mt-1 text-xs text-white/50">
                  {activePlayer.city || "Location unavailable"}
                </p>
              </div>
            </div>

            {playerModal === "details" ? (
              <>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-white/5 p-3">
                    <p className="text-[10px] text-white/40">Batting</p>
                    <p className="mt-1 text-sm font-bold">
                      {activePlayer.battingStyle ||
                        activePlayer.batting ||
                        "N/A"}
                    </p>
                  </div>

                  <div className="rounded-xl bg-white/5 p-3">
                    <p className="text-[10px] text-white/40">Bowling</p>
                    <p className="mt-1 text-sm font-bold">
                      {activePlayer.bowlingStyle ||
                        activePlayer.bowling ||
                        "N/A"}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={
                    !isEditable || awardedPlayerIds.has(idOf(activePlayer))
                  }
                  onClick={() => setPlayerModal("bid")}
                  className="mt-4 w-full rounded-xl bg-lime py-3 font-black text-pitch disabled:opacity-40"
                >
                  Continue to Bid
                </button>
              </>
            ) : (
              (() => {
                const playerId = idOf(activePlayer);
                const selected = selectedPlayers.includes(playerId);
                const limits = getLimits(activePlayer, direct);

                return (
                  <>
                    <div className="mt-4 rounded-xl border border-white/10 bg-pitch p-3">
                      <div className="flex justify-between text-xs text-white/45">
                        <span>Minimum bid</span>
                        <span>Maximum bid</span>
                      </div>

                      <div className="mt-1 flex justify-between font-black">
                        <span>{money(limits.min)}</span>
                        <span className="text-lime">{money(limits.max)}</span>
                      </div>

                      <label className="mt-4 block text-sm font-bold">
                        Your sealed bid
                        <input
                          type="number"
                          inputMode="numeric"
                          min={limits.min}
                          max={limits.max}
                          step="1"
                          value={bidAmounts[playerId] || ""}
                          disabled={!isEditable || busy}
                          onChange={(event) =>
                            updateBid(playerId, event.target.value)
                          }
                          placeholder={`${limits.min} - ${limits.max}`}
                          className="mt-2 w-full rounded-xl border border-white/10 bg-panel px-4 py-4 text-lg font-black outline-none focus:border-lime"
                        />
                      </label>

                      <p className="mt-2 text-[11px] text-white/40">
                        Enter an amount between {money(limits.min)} and{" "}
                        {money(limits.max)}.
                      </p>

                      <p className="mt-2 text-xs text-white/50">
                        Available purse: {money(remainingPurse)}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={
                        !isEditable ||
                        busy ||
                        !Number.isInteger(Number(bidAmounts[playerId])) ||
                        Number(bidAmounts[playerId]) < limits.min ||
                        Number(bidAmounts[playerId]) > limits.max ||
                        Number(bidAmounts[playerId]) > remainingPurse
                      }
                      onClick={() => {
                        if (!selected) togglePlayer(playerId);
                        setPlayerModal(null);
                      }}
                      className="mt-4 w-full rounded-xl bg-lime py-3.5 font-black text-pitch disabled:opacity-40"
                    >
                      {selected ? "Save Bid" : "Add to Preferences"}
                    </button>

                    {selected && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          togglePlayer(playerId);
                          setPlayerModal(null);
                        }}
                        className="mt-2 w-full rounded-xl border border-red-400/20 bg-red-400/10 py-3 text-sm font-bold text-red-300"
                      >
                        Remove from Preferences
                      </button>
                    )}
                  </>
                );
              })()
            )}
          </div>
        </div>
      )}
    </div>
  );
}
