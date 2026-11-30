import {
  startDirectTieBreak,
  submitDirectTieBreakBid,
  closeDirectTieBreak,
  resolveDirectTieBreak,
  getDirectSelectionSnapshot,
} from "../services/auctionFormatService.js";

export async function startTieBreakController(req, res, next) {
  try {
    const result = await startDirectTieBreak({
      auctionId: req.params.auctionId,
      tieId: req.params.tieId,
      userId: req.user._id,
    });

    res.json({
      success: true,
      message: "Tie-break round started.",
      ...result,
    });
  } catch (error) {
    next(error);
  }
}

export async function submitTieBreakBidController(req, res, next) {
  try {
    const result = await submitDirectTieBreakBid({
      auctionId: req.params.auctionId,
      tieId: req.params.tieId,
      teamId: req.body.teamId,
      amount: req.body.amount,
      userId: req.user._id,
    });

    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function closeTieBreakController(req, res, next) {
  try {
    const result = await closeDirectTieBreak({
      auctionId: req.params.auctionId,
      tieId: req.params.tieId,
      userId: req.user._id,
    });

    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function resolveTieBreakController(req, res, next) {
  try {
    const result = await resolveDirectTieBreak({
      auctionId: req.params.auctionId,
      tieId: req.params.tieId,
      userId: req.user._id,
    });

    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function getTieBreaksController(req, res, next) {
  try {
    const result = await getDirectSelectionSnapshot(
      req.params.auctionId,
      req.user,
    );

    res.json({
      success: true,
      ties: result.auction?.directAuction?.ties || [],
    });
  } catch (error) {
    next(error);
  }
}
