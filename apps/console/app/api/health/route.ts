import { NextResponse } from "next/server";

export function GET() {
  return NextResponse.json({
    status: "ok",
    service: "hilbras-console",
    version: "0.0.0",
  });
}
