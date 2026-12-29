const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

(async () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"));
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise(resolve => server.listen(4173, "127.0.0.1", resolve));

  let browser;
  const pageErrors = [];
  const results = [];
  const record = (name, details) => results.push({ name, details: details || "OK" });

  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("dialog", dialog => dialog.accept());

    await page.goto("http://127.0.0.1:4173/", { waitUntil: "load" });
    await page.locator("#mgrname").waitFor();
    await page.locator("#mgrname").fill("Regression Manager");
    await page.locator("#mgrcountry").selectOption({ label: "Inggris" });
    await page.getByRole("button", { name: /Main Game/ }).click();
    await page.locator("#leaguechoice").waitFor();
    await page.locator("#leaguechoice").selectOption({ label: "Inggris" });
    await page.locator("#clubchoice").selectOption({ label: "Arsenal" });
    await page.getByRole("button", { name: /Mulai karier/ }).click();
    await page.waitForFunction(() => document.getElementById("startcover").style.display === "none");

    const career = await page.evaluate(() => ({
      club: S.club,
      season: S.season,
      playerCount: S.players.length,
      starters: S.players.filter(p => p.starter).length,
      leagueCount: S.league.length
    }));
    assert(career.club === "Arsenal", "Klub pilihan tidak tersimpan.");
    assert(career.playerCount >= 18 && career.playerCount <= 25, "Jumlah skuad awal tidak wajar: " + career.playerCount);
    assert(career.starters === 11, "Starter awal bukan 11 pemain: " + career.starters);
    record("Buat karier baru", career);

    await page.evaluate(() => show("squad"));
    const squadText = await page.locator("#screen").innerText();
    assert(/GK|Kiper/.test(squadText), "Panduan posisi tidak tampil di skuad.");
    await page.evaluate(() => show("tactics"));
    await page.evaluate(() => {
      setAdvancedTactic("pressing", "Ekstrem");
      setAdvancedTactic("passing", "Langsung");
      setAdvancedTactic("counterPress", true);
    });
    const tactics = await page.evaluate(() => ({
      pressing: S.advancedTactics.pressing,
      passing: S.advancedTactics.passing,
      counterPress: S.advancedTactics.counterPress
    }));
    assert(tactics.pressing === "Ekstrem" && tactics.passing === "Langsung" && tactics.counterPress === true,
      "Pengaturan taktik tidak tersimpan.");
    record("Skuad dan taktik", tactics);

    await page.evaluate(() => show("training"));
    await page.locator("#training_focus").selectOption({ label: "Menyerang" });
    await page.locator("#training_intensity").selectOption({ label: "Normal" });
    await page.getByRole("button", { name: /Mulai sesi latihan/ }).click();
    const training = await page.evaluate(() => ({ action: S.weekAction, money: S.money }));
    assert(String(training.action).indexOf("Latihan") === 0, "Latihan tidak mengunci aktivitas pekan.");
    record("Latihan", training);

    for (const tab of ["contracts", "inbox", "reports", "europe", "aiworld", "cup", "staff", "facilities", "divisions", "national", "players", "archives", "youth", "saves", "positions"]) {
      await page.evaluate(t => show(t), tab);
      const screen = await page.locator("#screen").innerText();
      assert(screen.trim().length > 0, "Halaman kosong: " + tab);
      record("Halaman " + tab, screen.slice(0, 100).replace(/\s+/g, " "));
    }

    await page.evaluate(() => show("contracts"));
    await page.evaluate(() => openNegotiationAt(0));
    assert(await page.locator("#contract_wage").count() === 1, "Form negosiasi tidak muncul.");
    record("Form negosiasi kontrak");

    await page.evaluate(() => show("market"));
    await page.evaluate(() => searchMarket());
    const market = await page.evaluate(() => ({ count: (S.market || []).length }));
    assert(market.count > 0, "Scouting tidak menemukan kandidat transfer.");
    record("Scouting transfer", market);

    await page.evaluate(() => show("saves"));
    await page.locator("#saveSlot").selectOption("1");
    const beforeSave = await page.evaluate(() => { saveCareerSlot(); return S.money; });
    await page.evaluate(() => { S.money = 123; });
    await page.evaluate(() => loadCareerSlot());
    const afterLoad = await page.evaluate(() => S.money);
    assert(afterLoad === beforeSave, "Save/load tidak memulihkan saldo.");
    record("Save/load slot", { restoredMoney: afterLoad });

    await page.evaluate(() => { show("dashboard"); playMatch(); });
    await page.waitForFunction(() => !!S.liveMatch);
    const match = await page.evaluate(() => {
      stopMatchClock();
      let ticks = 0;
      while (S.liveMatch && !S.liveMatch.done && ticks < 92) {
        advanceMatch();
        ticks++;
      }
      return {
        ticks,
        week: S.week,
        season: S.season,
        report: S.lastMatchReport ? S.lastMatchReport.score : null,
        stillLive: !!S.liveMatch
      };
    }, null, { timeout: 60000 });
    assert(match.ticks >= 90 && match.stillLive === false, "Pertandingan tidak selesai otomatis: " + JSON.stringify(match));
    assert(match.report && match.report.length === 2, "Laporan pertandingan tidak tercatat.");
    record("Pertandingan live otomatis", match);

    const awayMatch = await page.evaluate(() => {
      const fixture = S.fixtures.find(f => !f.done && f.b === 0);
      if (!fixture) return { missingFixture: true };
      const userPositionsBefore = S.players.map(p => [String(p.id), p.pos]);
      const opponentIndex = fixture.a;
      const opponentRoster = S.clubRosters && S.clubRosters[opponentIndex];
      const opponentPositionsBefore = (opponentRoster || []).map(p => [String(p.id), p.pos]);
      startLiveFixture(fixture, "league");
      stopMatchClock();
      const m = S.liveMatch;
      const userIds = S.players.filter(p => p.starter && !p.injuryWeeks && !p.banWeeks && !p.loanedOut).map(p => String(p.id));
      const trackedUserIds = m.playerStats[1].map(p => String(p.id));
      const aiIds = m.playerStats[0].map(p => String(p.id));
      const userNaturalPositionsUnchanged = JSON.stringify(userPositionsBefore) === JSON.stringify(S.players.map(p => [String(p.id), p.pos]));
      const opponentNaturalPositionsUnchanged = !opponentRoster || JSON.stringify(opponentPositionsBefore) === JSON.stringify(opponentRoster.map(p => [String(p.id), p.pos]));
      m.score[0] = 0;
      m.score[1] = 1;
      m.minute = 55;
      runOpponentCoach(0);
      const AIAdaptsWhenBehind = ["Serang", "Sangat menyerang"].includes(m.aiCoachState[0].mentality);
      m.minute = 60;
      m.energy[0] = m.energy[0] || {};
      m.enemyPlayers.filter(p => p.starter && p.pos !== "GK").forEach(p => { m.energy[0][p.id] = 35; });
      runOpponentCoach(0);
      m.minute = 70;
      runOpponentCoach(0);
      const pitchPlayerIndex = matchPlayers(0).findIndex(p => matchPlayerPosition(p, 0) !== "GK");
      const savedBall = m.ball;
      const beforeMove = matchPitchCoords(0, pitchPlayerIndex, 0);
      m.ball = { x: 80, y: 20 };
      const afterMove = matchPitchCoords(0, pitchPlayerIndex, 0);
      m.ball = savedBall;
      const playersRespondToBall = pitchPlayerIndex >= 0 &&
        Math.abs(beforeMove.x - afterMove.x) + Math.abs(beforeMove.y - afterMove.y) > 1;
      const result = {
        fixture: [fixture.a, fixture.b],
        userSide: 1,
        userStatsCorrectlyOnAwaySide: userIds.length === 11 && userIds.every(id => trackedUserIds.includes(id)),
        AIStatsOnHomeSide: aiIds.length >= 11,
        userFormationSlots: Object.keys(m.playerPositions[1] || {}).length,
        AIFormationSlots: Object.keys(m.playerPositions[0] || {}).length,
        userNaturalPositionsUnchanged,
        opponentNaturalPositionsUnchanged,
        AIAdaptsWhenBehind,
        AIFormationShiftWhenBehind: m.aiCoachState[0].formation === "4-2-4",
        playersRespondToBall,
        substitutionsWithinLimit: m.substitutionCount[0] <= 5
      };
      S.liveMatch = null;
      render("dashboard");
      return result;
    });
    assert(!awayMatch.missingFixture, "Jadwal tandang tidak ditemukan untuk pengujian.");
    assert(awayMatch.userStatsCorrectlyOnAwaySide, "Statistik pemain kita tertukar pada laga tandang: " + JSON.stringify(awayMatch));
    assert(awayMatch.AIStatsOnHomeSide, "Statistik AI tidak masuk sisi kandang.");
    assert(awayMatch.userFormationSlots === 11 && awayMatch.AIFormationSlots === 11, "Pemetaan formasi laga tandang tidak lengkap: " + JSON.stringify(awayMatch));
    assert(awayMatch.userNaturalPositionsUnchanged && awayMatch.opponentNaturalPositionsUnchanged, "Posisi alami pemain berubah saat formasi diterapkan.");
    assert(awayMatch.AIAdaptsWhenBehind, "Pelatih AI tidak mengubah pendekatan saat tertinggal.");
    assert(awayMatch.AIFormationShiftWhenBehind, "Pelatih AI tidak mengubah formasi saat tertinggal di akhir laga.");
    assert(awayMatch.playersRespondToBall, "Posisi pemain tidak mengikuti pergerakan bola.");
    assert(awayMatch.substitutionsWithinLimit, "AI melampaui batas pergantian pemain.");
    record("Laga tandang, formasi, dan adaptasi AI", awayMatch);


    const seasonChecks = [];
    for (let cycle = 0; cycle < 2; cycle++) {
      const result = await page.evaluate(() => {
        const oldSeason = S.season;
        const oldAge = S.players[0] && S.players[0].age;
        S.fixtures.forEach(f => {
          if (!f.done) recordFixtureResult(f, Math.floor(Math.random() * 4), Math.floor(Math.random() * 4));
        });
        finishSeason(false);
        return {
          oldSeason,
          newSeason: S.season,
          archiveCount: S.seasonArchive.length,
          playerAgeBefore: oldAge,
          playerAgeAfter: S.players[0] && S.players[0].age,
          week: S.week,
          leagueTeams: S.league.length
        };
      });
      assert(result.newSeason === result.oldSeason + 1, "Musim tidak berganti: " + JSON.stringify(result));
      assert(result.archiveCount >= cycle + 1, "Arsip musim tidak bertambah.");
      assert(result.week === 1, "Pekan tidak kembali ke pekan 1.");
      seasonChecks.push(result);
    }
    record("Dua pergantian musim", seasonChecks);

    assert(pageErrors.length === 0, "Kesalahan JavaScript browser: " + pageErrors.join(" | "));
    record("Browser runtime", "Tidak ada pageerror.");

    console.log(JSON.stringify({ status: "PASS", results }, null, 2));
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  } catch (error) {
    console.error(JSON.stringify({
      status: "FAIL",
      error: error.stack || String(error),
      results,
      pageErrors
    }, null, 2));
    if (browser) await browser.close().catch(() => {});
    await new Promise(resolve => server.close(resolve));
    process.exitCode = 1;
  }
})();
