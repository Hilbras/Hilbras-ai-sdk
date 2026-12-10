import { createOpenAPIDocument } from "@hilbras/protocol/openapi";
import { NextResponse } from "next/server";

// The document is derived only from compile-time schemas and never changes
// per request, so build it once at module load instead of on every call.
const document = createOpenAPIDocument();

export function GET() {
  return NextResponse.json(document);
}
