import express from "express";

import {
  startTieBreakController,
  submitTieBreakBidController,
  closeTieBreakController,
  resolveTieBreakController,
  getTieBreaksController,
} from "../controllers/directTieBreakController.js";

import { protect } from "../middleware/auth.js";

const router = express.Router();

router.use(protect);

router.get("/:auctionId/direct/ties", getTieBreaksController);

router.post("/:auctionId/direct/ties/:tieId/start", startTieBreakController);

router.post("/:auctionId/direct/ties/:tieId/bid", submitTieBreakBidController);

router.post("/:auctionId/direct/ties/:tieId/close", closeTieBreakController);

router.post(
  "/:auctionId/direct/ties/:tieId/resolve",
  resolveTieBreakController,
);

export default router;
