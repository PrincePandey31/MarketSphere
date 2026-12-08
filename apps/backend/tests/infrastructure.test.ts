import { describe, it, expect } from "vitest";
import request from "supertest";
import { app } from "../src/app.js";

describe("MarketSphere infrastructure", () => {
  it("returns API information", async () => {
    const response = await request(app).get("/");

    expect(response.status).toBe(200);
    expect(response.body.name).toBe("MarketSphere API");
  });

  it("returns healthy status", async () => {
    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("healthy");
  });

  it("rejects unknown routes", async () => {
    const response = await request(app).get("/unknown");

    expect(response.status).toBe(404);
  });

  it("rejects malformed JSON", async () => {
    const response = await request(app)
      .post("/")
      .set("Content-Type", "application/json")
      .send("{invalid");

    expect(response.status).toBe(400);
  });

  it("does not expose the server framework header", async () => {
    const response = await request(app).get("/health");

    expect(response.headers["x-powered-by"]).toBeUndefined();
  });
});
