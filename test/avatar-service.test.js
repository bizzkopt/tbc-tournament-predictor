const test = require("node:test");
const assert = require("node:assert/strict");
const AvatarService = require("../public/avatar-service.js");

test("validates Roblox identities and CDN image URLs", () => {
  assert.equal(AvatarService.normalizeUserId(" 1558177074 "), "1558177074");
  assert.equal(AvatarService.normalizeUserId("unknown"), "");
  assert.equal(AvatarService.isRobloxImageUrl("https://tr.rbxcdn.com/avatar.png"), true);
  assert.equal(AvatarService.isRobloxImageUrl("https://www.roblox.com/headshot-thumbnail/image?userId=1"), true);
  assert.equal(AvatarService.isRobloxImageUrl("https://example.com/avatar.png"), false);
  assert.equal(AvatarService.isAvatarImageUrl("/api/avatar-image?id=822886307"), true);
  assert.equal(AvatarService.isAvatarImageUrl("/api/avatar-image?id=unknown"), false);
});

test("batches avatar requests and reuses the resolved URL", async (context) => {
  AvatarService.resetForTests();
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async (url) => {
    calls += 1;
    assert.match(String(url), /thumbnails\.roblox\.com/);
    return {
      ok: true,
      async json() {
        return {
          data: [
            { targetId: 1558177074, state: "Completed", imageUrl: "https://tr.rbxcdn.com/bizkopt.png" },
            { targetId: 528426667, state: "Completed", imageUrl: "https://tr.rbxcdn.com/fast.png" },
          ],
        };
      },
    };
  };
  context.after(() => {
    global.fetch = originalFetch;
    AvatarService.resetForTests();
  });

  const [bizkopt, fast, duplicate] = await Promise.all([
    AvatarService.getAvatarUrl("1558177074"),
    AvatarService.getAvatarUrl("528426667"),
    AvatarService.getAvatarUrl("1558177074"),
  ]);
  assert.equal(bizkopt, "https://tr.rbxcdn.com/bizkopt.png");
  assert.equal(fast, "https://tr.rbxcdn.com/fast.png");
  assert.equal(duplicate, bizkopt);
  assert.equal(calls, 1);
  assert.equal(await AvatarService.getAvatarUrl("1558177074"), bizkopt);
  assert.equal(calls, 1);
});

test("uses the CDN URL returned by the same-origin avatar API", async (context) => {
  AvatarService.resetForTests();
  const originalFetch = global.fetch;
  const originalLocation = global.location;
  global.location = { hostname: "tbc-predictor.example", protocol: "https:" };
  global.fetch = async (url) => {
    assert.match(String(url), /^\/api\/avatars\?ids=/);
    return {
      ok: true,
      async json() {
        return {
          data: [
            { targetId: 822886307, state: "Completed", imageUrl: "https://tr.rbxcdn.com/astral.png" },
          ],
        };
      },
    };
  };
  context.after(() => {
    global.fetch = originalFetch;
    if (originalLocation === undefined) delete global.location;
    else global.location = originalLocation;
    AvatarService.resetForTests();
  });

  assert.equal(await AvatarService.getAvatarUrl("822886307"), "https://tr.rbxcdn.com/astral.png");
});

test("provides bounded image fallbacks for hosted pages", () => {
  const originalLocation = global.location;
  global.location = { hostname: "localhost", protocol: "http:" };
  const candidates = AvatarService.avatarCandidates("822886307", "https://tr.rbxcdn.com/astral.png");
  if (originalLocation === undefined) delete global.location;
  else global.location = originalLocation;
  assert.deepEqual(candidates, [
    "https://tr.rbxcdn.com/astral.png",
    "/api/avatar-image?id=822886307",
    "https://www.roblox.com/headshot-thumbnail/image?userId=822886307&width=150&height=150&format=png",
  ]);
});

test("falls back to a direct Roblox headshot image when JSON APIs fail", async (context) => {
  AvatarService.resetForTests();
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error("offline"); };
  context.after(() => {
    global.fetch = originalFetch;
    AvatarService.resetForTests();
  });

  assert.equal(
    await AvatarService.getAvatarUrl("822886307"),
    "https://www.roblox.com/headshot-thumbnail/image?userId=822886307&width=150&height=150&format=png",
  );
});
