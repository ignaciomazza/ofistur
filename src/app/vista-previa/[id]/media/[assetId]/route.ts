import { NextResponse, type NextRequest } from "next/server";
import { resolveWebsiteMedia } from "@/services/websites/media";
import {
  previewCookie,
  sharedPreviewAsset,
} from "@/services/websites/preview-links";

export const dynamic = "force-dynamic";
export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{ id: string; assetId: string }>;
  },
) {
  const { id, assetId } = await params;
  const asset = await sharedPreviewAsset(
    id,
    req.cookies.get(previewCookie)?.value,
    assetId,
  );
  const source = await resolveWebsiteMedia(asset);
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (!source) return new Response(null, { status: 404, headers });
  if (typeof source === "string")
    return NextResponse.redirect(new URL(source, req.url), {
      status: 307,
      headers,
    });
  return new Response(new Uint8Array(source.data), {
    headers: { ...headers, "Content-Type": source.mimeType },
  });
}
