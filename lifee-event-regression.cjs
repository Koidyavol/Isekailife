const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

(async () => {
  const html = fs.readFileSync(path.join(__dirname, "lifee.html"), "utf8");
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise(resolve => server.listen(4174, "127.0.0.1", resolve));

  let browser;
  const pageErrors = [];
  const results = [];
  const record = (name, detail = "OK") => results.push({ name, detail });

  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));

    await page.goto("http://127.0.0.1:4174/lifee.html", { waitUntil: "load" });
    await page.locator("#welcome").getByRole("button", { name: /Buat kehidupan baru/ }).click();
    await page.locator("#setup").waitFor({ state: "visible" });
    await page.locator("#playerName").fill("Event Regression");
    await page.locator("#playerGender").selectOption("Laki-laki");
    await page.locator("#playerCountry").selectOption("Indonesia");
    await page.locator("#setup").getByRole("button", { name: /Mulai hidup baru/ }).click();
    await page.locator("#app").waitFor({ state: "visible" });

    await page.locator('[data-action="age"]').click();
    await page.locator("#eventPopup").waitFor({ state: "visible" });
    const firstEvent = await page.evaluate(() => ({
      age: G.age,
      title: G.pendingEvent && G.pendingEvent.title,
      category: G.pendingEvent && G.pendingEvent.category,
      choices: G.pendingEvent && G.pendingEvent.choices.length,
      inlineEventButtons: document.querySelectorAll('#view [data-action="event"]').length
    }));
    assert(firstEvent.age === 1, "Umur tidak naik satu tahun saat event pertama muncul.");
    assert(firstEvent.title && firstEvent.choices >= 2, "Event popup atau pilihan event tidak muncul.");
    assert(firstEvent.inlineEventButtons === 0, "Event masih tampil sebagai kartu inline.");
    record("Popup event pertama", firstEvent);

    await page.evaluate(() => ageUp());
    const blockedAge = await page.evaluate(() => G.age);
    assert(blockedAge === 1, "Umur bertambah ketika event sebelumnya belum dipilih.");
    await page.locator("#eventPopup .life-event-choice").first().click();
    await page.locator("#eventPopup").waitFor({ state: "hidden" });
    const resolved = await page.evaluate(() => ({
      pending: !!G.pendingEvent,
      eventLog: G.log.some(row => String(row.text).includes("Event "))
    }));
    assert(!resolved.pending && resolved.eventLog, "Keputusan event tidak diselesaikan atau tidak dicatat.");
    record("Pilihan event dan pengunci giliran", resolved);

    const promotionBefore = await page.evaluate(() => {
      G.age = 35;
      G.pendingEvent = null;
      G.job = { ...JOBS.find(job => job.id === "admin"), rank: 1, salary: 48000000, workplace: "office" };
      G.eventHistory = [];
      window.__savedLifeEventCatalog = LIFE_EVENT_CATALOG.slice();
      const definition = LIFE_EVENT_CATALOG.find(item => item.id === "npc_promotion");
      if (!definition) throw new Error("Template event promosi NPC tidak tersedia.");
      LIFE_EVENT_CATALOG.splice(0, LIFE_EVENT_CATALOG.length, definition);
      const event = makeEvent();
      G.pendingEvent = event;
      render();
      const npc = findNpc(event.targetNpcId);
      return { id: npc.id, salary: npc.salary, level: npc.careerLevel || 1, title: event.title };
    });
    await page.locator("#eventPopup .life-event-choice").first().click();
    const promotionAfter = await page.evaluate(id => {
      const npc = findNpc(id);
      const result = { salary: npc.salary, level: npc.careerLevel, history: npc.careerHistory || [] };
      LIFE_EVENT_CATALOG.splice(0, LIFE_EVENT_CATALOG.length, ...window.__savedLifeEventCatalog);
      delete window.__savedLifeEventCatalog;
      return result;
    }, promotionBefore.id);
    assert(promotionAfter.salary > promotionBefore.salary, "Event promosi tidak meningkatkan gaji NPC.");
    assert(promotionAfter.level > promotionBefore.level, "Event promosi tidak menaikkan level karier NPC.");
    assert(promotionAfter.history.some(item => item.type === "Promosi"), "Riwayat promosi NPC tidak tercatat.");
    record("Event promosi NPC", promotionAfter);

    const babyBefore = await page.evaluate(() => {
      G.world.forEach(npc => { npc.partnerId = null; npc.children = []; });
      const parent = upgradeNpc(makeNpc(32, "Laki-laki", { name: "Parent Event Test", children: [], parents: [] }));
      const partner = upgradeNpc(makeNpc(30, "Perempuan", { name: "Partner Event Test", children: [], parents: [] }));
      parent.partnerId = partner.id;
      partner.partnerId = parent.id;
      G.world.push(parent, partner);
      G.eventHistory = [];
      window.__savedLifeEventCatalog = LIFE_EVENT_CATALOG.slice();
      const definition = LIFE_EVENT_CATALOG.find(item => item.id === "npc_new_baby");
      if (!definition) throw new Error("Template event keluarga NPC tidak tersedia.");
      LIFE_EVENT_CATALOG.splice(0, LIFE_EVENT_CATALOG.length, definition);
      const previousRandom = Math.random;
      Math.random = () => 0;
      const event = makeEvent();
      Math.random = previousRandom;
      G.pendingEvent = event;
      render();
      return { id: event.targetNpcId, partnerId: findNpc(event.targetNpcId).partnerId, worldCount: G.world.length };
    });
    await page.locator("#eventPopup .life-event-choice").first().click();
    const babyAfter = await page.evaluate(data => {
      const parent = findNpc(data.id);
      const partner = findNpc(data.partnerId);
      const childId = parent.children[parent.children.length - 1];
      const child = findNpc(childId);
      const result = {
        worldCount: G.world.length,
        parentLinked: parent.children.length > 0 && child && child.parents.includes(parent.id),
        partnerLinked: partner.children.includes(childId) && child && child.parents.includes(partner.id)
      };
      LIFE_EVENT_CATALOG.splice(0, LIFE_EVENT_CATALOG.length, ...window.__savedLifeEventCatalog);
      delete window.__savedLifeEventCatalog;
      return result;
    }, babyBefore);
    assert(babyAfter.worldCount === babyBefore.worldCount + 1, "Event keluarga NPC tidak membuat anggota keluarga baru.");
    assert(babyAfter.parentLinked && babyAfter.partnerLinked, "Relasi orang tua dan anak NPC tidak tersambung.");
    record("Event keluarga NPC", babyAfter);

    await page.evaluate(() => {
      G.pendingEvent = {
        title: "Event save test",
        text: "Memeriksa kompatibilitas event lama.",
        choices: [{ label: "Lanjutkan", effect: { stats: { happiness: 1 } } }]
      };
      render();
      saveGame(true);
    });
    await page.reload({ waitUntil: "load" });
    await page.locator("#eventPopup").waitFor({ state: "visible" });
    const restored = await page.evaluate(() => ({
      title: G.pendingEvent && G.pendingEvent.title,
      version: G.version,
      modalVisible: document.getElementById("eventPopup").style.display === "flex"
    }));
    assert(restored.title === "Event save test" && restored.modalVisible, "Event yang tersimpan tidak kembali ke popup saat reload.");
    record("Pemulihan event dari save", restored);

    assert(pageErrors.length === 0, "Browser runtime error: " + pageErrors.join(" | "));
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
