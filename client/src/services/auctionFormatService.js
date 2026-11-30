import { api } from "../lib/api";

const BASE_URL = (auctionId) => `/auction-formats/${auctionId}/direct`;

export const directAuctionService = {
  // Get Direct Selection state
  async getState(auctionId) {
    const { data } = await api.get(BASE_URL(auctionId));
    return data;
  },

  // Organizer opens bid submissions
  async openSubmissions(auctionId, deadline, categoryLimits) {
    const { data } = await api.post(`${BASE_URL(auctionId)}/open`, {
      deadline,
      categoryLimits,
    });

    return data;
  },

  // Team owner submits sealed bids
  async submitBids(auctionId, teamId, bids) {
    const { data } = await api.post(`${BASE_URL(auctionId)}/submit`, {
      teamId,
      bids,
    });

    return data;
  },

  // Organizer closes submissions.
  // Backend automatically awards unique highest bids.
  async closeSubmissions(auctionId) {
    const { data } = await api.post(`${BASE_URL(auctionId)}/close`);
    return data;
  },

  // Retained for any existing manual/tie-break workflow.
  async awardPlayer(auctionId, playerId, teamId, remarks = "") {
    const { data } = await api.post(`${BASE_URL(auctionId)}/award`, {
      playerId,
      teamId,
      remarks,
    });

    return data;
  },

  async updateCategoryLimits(auctionId, categoryLimits) {
    const { data } = await api.patch(`${BASE_URL(auctionId)}/limits`, {
      categoryLimits,
    });

    return data;
  },

  async updatePlayerLimits(auctionId, playerId, limits) {
    const { data } = await api.patch(`${BASE_URL(auctionId)}/player-limits`, {
      playerId,
      min: limits.min,
      max: limits.max,
    });

    return data;
  },

  async removePlayerLimits(auctionId, playerId) {
    const { data } = await api.delete(
      `${BASE_URL(auctionId)}/player-limits/${playerId}`,
    );

    return data;
  },

  startTieBreak: (auctionId, tieId) =>
    api.post(`/auctions/${auctionId}/direct/ties/${tieId}/start`),

  submitTieBreakBid: (auctionId, tieId, teamId, amount) =>
    api.post(`/auctions/${auctionId}/direct/ties/${tieId}/bid`, {
      teamId,
      amount,
    }),

  closeTieBreak: (auctionId, tieId) =>
    api.post(`/auctions/${auctionId}/direct/ties/${tieId}/close`),

  resolveTieBreak: (auctionId, tieId) =>
    api.post(`/auctions/${auctionId}/direct/ties/${tieId}/resolve`),

  getTieBreaks: (auctionId) => api.get(`/auctions/${auctionId}/direct/ties`),
};

export default directAuctionService;
