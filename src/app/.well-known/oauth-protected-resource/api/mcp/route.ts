import { app } from "@/server/bootstrap";

export function GET(req: Request) {
  const url = new URL(req.url);
  url.pathname = "/api/mcp/resource";
  return app.fetch(new Request(url, req));
}
