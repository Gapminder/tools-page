// Local-only outage fixture: CORS succeeds, but CMS requests outlast the app timeout.
import { createServer } from "node:http";

const server = createServer((request, response) => {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Headers", request.headers["access-control-request-headers"] || "authorization,apikey,content-type,x-client-info");
  response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (request.method === "OPTIONS") {
    response.writeHead(204).end();
    return;
  }
  console.log("Simulating slow CMS: " + request.url);
  setTimeout(() => {
    response.writeHead(503, { "Content-Type": "application/json" }).end('{"message":"Simulated CMS outage"}');
  }, 10000);
});
server.listen(18099, "127.0.0.1", () => console.log("Slow CMS fixture listening on http://localhost:18099"));
