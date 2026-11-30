import type { NextApiRequest, NextApiResponse } from "next";
import { requireGroupFinanceContext } from "@/lib/groups/financeShared";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end();
  }
  const ctx = await requireGroupFinanceContext(req, res, {
    operation: "permissions",
  });
  if (!ctx) return;
  return res.status(200).json(ctx.permissions);
}
