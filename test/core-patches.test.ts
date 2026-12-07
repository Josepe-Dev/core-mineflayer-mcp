import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "node:events";
import { installStdioGuard } from "../src/stdio-guard.js";
import { refreshRecipeData, isRecipePatched } from "../src/bot/recipe-fix.js";
import { filterEntities } from "../src/bot/state.js";
import { EventBus } from "../src/bot/events.js";
import { wireBotEvents, parseFormattedPlayerChat } from "../src/bot/wire-events.js";
import { buildHudSnapshot, dataResult } from "../src/util/result.js";
import { registerInventory } from "../src/tools/inventory.js";
import { registerCrafting } from "../src/tools/crafting.js";
import { registerDigging } from "../src/tools/digging.js";

describe("core-mineflayer-mcp patches", () => {
  it("redirects console.log and console.warn to stderr", () => {
    installStdioGuard();
    const errSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const outSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      console.log("hello", 123);
      console.warn("warn-msg");
      expect(outSpy).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalledTimes(2);
      expect(String(errSpy.mock.calls[0]?.[0])).toContain("hello 123");
      expect(String(errSpy.mock.calls[1]?.[0])).toContain("warn-msg");
    } finally {
      errSpy.mockRestore();
      outSpy.mockRestore();
    }
  });

  it("patches multiple bot instances via WeakSet on reconnect", () => {
    const mkBot = () => ({
      registry: { recipes: { 5: [{ result: { id: 5, count: 4 }, inShape: [[{ id: 17, count: 1 }]] }] } },
      inventory: { count: () => 1 },
    });
    const bot1 = mkBot() as any;
    const bot2 = mkBot() as any;
    refreshRecipeData(bot1);
    expect(isRecipePatched(bot1)).toBe(true);
    expect(bot1.recipesAll(5)).toHaveLength(1);
    expect(isRecipePatched(bot2)).toBe(false);
    refreshRecipeData(bot2);
    expect(isRecipePatched(bot2)).toBe(true);
    expect(bot2.recipesAll(5)).toHaveLength(1);
  });

  it("filters entities by mobType using displayName/name without reading deprecated entity.mobType", () => {
    const entity: any = {
      id: 10,
      name: "zombie",
      displayName: "Zombie",
      position: { x: 1, y: 64, z: 1, distanceTo: () => 2 },
    };
    Object.defineProperty(entity, "mobType", {
      get() {
        throw new Error("Deprecated entity.mobType accessed!");
      },
    });
    const bot: any = { entity: { id: 1, position: { x: 0, y: 64, z: 0 } }, entities: { 10: entity } };
    const matched = filterEntities(bot, { mobType: "Zombie" });
    expect(matched).toHaveLength(1);
    expect(matched[0]?.id).toBe(10);
  });

  it("captures PaperMC/Essentials formatted chat via messagestr and suppresses bot echo", () => {
    const parsed = parseFormattedPlayerChat("§aS §c[Dueño] §fJosepe: §ehola core");
    expect(parsed).toEqual({ username: "Josepe", message: "hola core" });

    const bot = new EventEmitter() as any;
    bot.username = "CoreBot";
    const bus = new EventBus(50);
    wireBotEvents(bot, bus);

    bot.emit("messagestr", "S [Dueño] Josepe: ven aca", "chat");
    bot.emit("messagestr", "S [Miembro] CoreBot: voy!", "chat");
    bot.emit("chat", "Steve", "hola");
    bot.emit("messagestr", "<Steve> hola", "chat"); // duplicate of vanilla chat

    const drained = bus.drain();
    expect(drained.events).toHaveLength(2);
    expect(drained.events[0]?.type).toBe("chat");
    expect(drained.events[0]?.data).toMatchObject({ username: "Josepe", message: "ven aca", formatted: true });
    expect(drained.events[1]?.data).toMatchObject({ username: "Steve", message: "hola" });
  });

  it("attaches compact _hud to action tool results", () => {
    const hud = buildHudSnapshot({
      health: 18.44,
      food: 16,
      entity: { position: { x: 10.24, y: 64.0, z: -5.77 } },
      heldItem: { name: "diamond_sword" },
    } as any);
    expect(hud).toEqual({ hp: 18.4, food: 16, pos: [10.2, 64, -5.8], held: "diamond_sword" });
    const res = dataResult({ attacked: true }, hud);
    expect(res.structuredContent).toMatchObject({ attacked: true, _hud: hud });
    expect((res.content[0] as any).text).toContain("_hud");
  });

  it("handles null and numeric empty cells in shaped recipes (e.g. iron_chestplate / diamond_pickaxe)", () => {
    const bot: any = {
      registry: {
        recipes: {
          311: [
            {
              result: { id: 311, count: 1 },
              inShape: [
                [{ id: 265, count: 1 }, null, { id: 265, count: 1 }],
                [265, 265, 265],
                [{ id: 265, count: 1 }, null, { id: 265, count: 1 }],
              ],
            },
          ],
        },
      },
      inventory: { count: (id: number) => (id === 265 ? 7 : 0) },
    };
    refreshRecipeData(bot);
    const all = bot.recipesAll(311);
    expect(all).toHaveLength(1);
    expect(all[0].requiresTable).toBe(true);
    expect(all[0].inShape[0][1].id).toBe(-1);
    expect(all[0].inShape[1][0].id).toBe(265);
    expect(bot.recipesFor(311, null, 1, { id: 58 })).toHaveLength(1);
  });

  it("throws MISSING_ITEM cleanly in equip_item when item is absent from inventory", async () => {
    const handlers: Record<string, (args: any, ctx: any) => Promise<any>> = {};
    registerInventory((def: any) => {
      handlers[def.name] = def.handler;
    });
    const bot: any = {
      registry: { itemsByName: { iron_pickaxe: { id: 257, name: "iron_pickaxe", displayName: "Iron Pickaxe" } }, items: {} },
      inventory: { items: () => [] },
      equip: vi.fn(),
    };
    const ctx: any = { manager: { requireBot: () => bot } };
    await expect(handlers["equip_item"]!({ item: "iron_pickaxe", destination: "hand" }, ctx)).rejects.toMatchObject({
      code: "MISSING_ITEM",
    });
    expect(bot.equip).not.toHaveBeenCalled();
  });

  it("deduplicates invariant breath events in wireBotEvents", () => {
    const bot = new EventEmitter() as any;
    bot.username = "CoreBot";
    bot.oxygenLevel = 20;
    const bus = new EventBus(50);
    wireBotEvents(bot, bus);

    bot.emit("breath");
    bot.emit("breath");
    bot.emit("breath");
    bot.oxygenLevel = 18;
    bot.emit("breath");
    bot.emit("breath");

    const drained = bus.drain();
    expect(drained.events).toHaveLength(2);
    expect(drained.events[0]?.data).toEqual({ oxygen: 20 });
    expect(drained.events[1]?.data).toEqual({ oxygen: 18 });
  });

  it("serializes consume calls and supports untilFull + batch toss_item", async () => {
    const handlers: Record<string, (args: any, ctx: any) => Promise<any>> = {};
    registerInventory((def: any) => {
      handlers[def.name] = def.handler;
    });
    const bot: any = {
      food: 10,
      heldItem: { type: 367, name: "rotten_flesh", count: 5 },
      registry: { itemsByName: { gravel: { id: 13, name: "gravel" } }, items: {} },
      inventory: {
        items: () => [{ type: 367, name: "rotten_flesh", count: 5 }, { type: 13, name: "gravel", count: 8 }],
        slots: { 10: { type: 13, name: "gravel", count: 8 } },
      },
      equip: vi.fn(),
      consume: vi.fn(async () => {
        bot.food = Math.min(20, bot.food + 4);
      }),
      toss: vi.fn(async () => undefined),
      tossStack: vi.fn(async () => undefined),
    };
    const ctx: any = { manager: { requireBot: () => bot } };

    const resConsume = await handlers["consume"]!({ untilFull: true }, ctx);
    expect(resConsume).toMatchObject({ ok: true, item: "rotten_flesh", consumed: 3, foodFull: true });
    expect(bot.consume).toHaveBeenCalledTimes(3);

    const resToss = await handlers["toss_item"]!({ items: ["gravel"] }, ctx);
    expect(resToss).toMatchObject({ ok: true, tossedItems: [{ item: "gravel", tossed: 8 }] });
    expect(bot.toss).toHaveBeenCalledWith(13, null, null);
  });

  it("reports missing ingredients in craft_item and out-of-reach distance in dig", async () => {
    const handlers: Record<string, (args: any, ctx: any) => Promise<any>> = {};
    registerCrafting((def: any) => {
      handlers[def.name] = def.handler;
    });
    registerDigging((def: any) => {
      handlers[def.name] = def.handler;
    });

    const bot: any = {
      entity: { position: { x: 0, y: 64, z: 0 } },
      registry: {
        itemsByName: { diamond_sword: { id: 276, name: "diamond_sword" }, stick: { id: 280, name: "stick" }, diamond: { id: 264, name: "diamond" } },
        items: { 276: { name: "diamond_sword" }, 280: { name: "stick" }, 264: { name: "diamond" } },
        blocksByName: { crafting_table: { id: 58 } },
      },
      inventory: { items: () => [{ name: "diamond", count: 6 }] },
      findBlock: () => null,
      recipesFor: () => [],
      recipesAll: () => [
        {
          result: { id: 276, count: 1 },
          requiresTable: true,
          ingredients: [
            { id: 264, count: 2 },
            { id: 280, count: 1 },
          ],
        },
      ],
      blockAt: () => ({ name: "deepslate_diamond_ore", position: { x: 0, y: 64, z: 8, distanceTo: () => 8 } }),
      canDigBlock: () => false,
    };
    const ctx: any = { manager: { requireBot: () => bot } };

    await expect(handlers["craft_item"]!({ item: "diamond_sword" }, ctx)).rejects.toMatchObject({
      code: "MISSING_MATERIALS",
      suggestions: expect.arrayContaining([
        expect.stringContaining("stick x1"),
        expect.stringContaining("crafting_table"),
      ]),
    });

    await expect(handlers["dig"]!({ x: 0, y: 64, z: 8 }, ctx)).rejects.toMatchObject({
      code: "UNSUPPORTED",
      message: expect.stringContaining("8.0 blocks away"),
    });
  });
});
