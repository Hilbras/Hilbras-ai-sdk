import { createOpenAPIDocument } from "@hilbras/protocol/openapi";
import { NextResponse } from "next/server";

export function GET() {
  return NextResponse.json(createOpenAPIDocument());
}
