import { api } from "../lib/api";

const BASE_URL = (auctionId) => `/auctions/${auctionId}/direct`;
const BASE_FORMAT_URL = (auctionId) => `/auction-formats/${auctionId}/direct`;

const TIE_BASE_URL = (auctionId) => `${BASE_FORMAT_URL(auctionId)}/ties`;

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

  // Team owner submits sealed bids in auction format its a dfferent route in BE
  async submitBids(auctionId, teamId, bids) {
    const { data } = await api.post(
      `/auction-formats/${auctionId}/direct/submit`,
      {
        teamId,
        bids,
      },
    );
    return data;
  },

  // Organizer closes submissions
  async closeSubmissions(auctionId) {
    const { data } = await api.post(
      `/auction-formats/${auctionId}/direct/close`,
    );
    return data;
  },

  // Manual award, if still used by your backend
  async awardPlayer(auctionId, playerId, teamId, remarks = "") {
    const { data } = await api.post(`${BASE_URL(auctionId)}/award`, {
      playerId,
      teamId,
      remarks,
    });
    return data;
  },

  // Update category limits
  async updateCategoryLimits(auctionId, categoryLimits) {
    const { data } = await api.patch(`${BASE_URL(auctionId)}/limits`, {
      categoryLimits,
    });
    return data;
  },

  // Update individual player limits
  async updatePlayerLimits(auctionId, playerId, limits) {
    const { data } = await api.patch(`${BASE_URL(auctionId)}/player-limits`, {
      playerId,
      min: Number(limits.min),
      max: Number(limits.max),
    });
    return data;
  },

  // Remove individual player limits
  async removePlayerLimits(auctionId, playerId) {
    const { data } = await api.delete(
      `${BASE_URL(auctionId)}/player-limits/${playerId}`,
    );
    return data;
  },

  // Get all tie-break records
  async getTieBreaks(auctionId) {
    const { data } = await api.get(TIE_BASE_URL(auctionId));
    return data;
  },

  // Organizer starts a tie-break round
  async startTieBreak(auctionId, tieId, amount) {
    console.log("amountamount", amount);

    const { data } = await api.post(
      `${TIE_BASE_URL(auctionId)}/${tieId}/start`,
      amount,
    );
    return data;
  },

  // Eligible team owner submits a sealed tie-break bid
  async submitTieBreakBid(auctionId, tieId, teamId, amount) {
    const payload = {
      teamId,
      amount: Number(amount),
    };

    const { data } = await api.post(
      `${TIE_BASE_URL(auctionId)}/${tieId}/bid`,
      payload,
    );

    return data;
  },

  // Organizer closes the tie-break round
  async closeTieBreak(auctionId, tieId) {
    const { data } = await api.post(
      `${TIE_BASE_URL(auctionId)}/${tieId}/close`,
    );
    return data;
  },

  // Organizer resolves the tie-break
  async resolveTieBreak(auctionId, tieId) {
    const { data } = await api.post(
      `${TIE_BASE_URL(auctionId)}/${tieId}/resolve`,
    );
    return data;
  },
};

export default directAuctionService;
