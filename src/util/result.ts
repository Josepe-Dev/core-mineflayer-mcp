/** Builders that turn handler return values / errors into MCP tool results. */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Bot } from "mineflayer";
import { toToolError } from "./errors.js";
import { truncate, safeClone, round } from "./format.js";
import { CHARACTER_LIMIT } from "../config.js";

export interface HudSnapshot {
  hp: number | null;
  food: number | null;
  pos: [number, number, number] | null;
  held: string | null;
}

export function buildHudSnapshot(bot: Bot | null | undefined): HudSnapshot | null {
  if (!bot) return null;
  const p = bot.entity?.position;
  return {
    hp: typeof bot.health === "number" ? round(bot.health, 1) : null,
    food: typeof bot.food === "number" ? round(bot.food, 1) : null,
    pos: p ? [round(p.x, 1), round(p.y, 1), round(p.z, 1)] : null,
    held: bot.heldItem?.name ?? null,
  };
}

/** Wrap a successful handler value (string or JSON-serialisable object), optionally attaching _hud. */
export function dataResult(data: unknown, hud?: HudSnapshot | null): CallToolResult {
  if (data === undefined) {
    if (hud) {
      const payload = { ok: true, _hud: hud };
      return {
        content: [{ type: "text", text: truncate(JSON.stringify(payload, null, 2)) }],
        structuredContent: payload,
      };
    }
    return { content: [{ type: "text", text: "ok" }] };
  }
  const clone = safeClone(data);
  if (clone === undefined) {
    const text = typeof data === "string" ? data : "[result could not be serialized]";
    return { content: [{ type: "text", text: truncate(text) }] };
  }
  let enriched: unknown = clone;
  if (hud) {
    enriched =
      clone !== null && typeof clone === "object" && !Array.isArray(clone)
        ? { ...(clone as Record<string, unknown>), _hud: (clone as Record<string, unknown>)["_hud"] ?? hud }
        : { value: clone, _hud: hud };
  }
  const rendered = typeof enriched === "string" ? enriched : JSON.stringify(enriched, null, 2);
  const result: CallToolResult = { content: [{ type: "text", text: truncate(rendered) }] };
  if (rendered.length <= CHARACTER_LIMIT) {
    result.structuredContent =
      enriched !== null && typeof enriched === "object" && !Array.isArray(enriched)
        ? (enriched as Record<string, unknown>)
        : { value: enriched };
  }
  return result;
}

export class RawToolResult {
  constructor(public readonly result: CallToolResult) {}
}

export function imageResult(base64: string, mimeType: string, altText?: string): RawToolResult {
  const content: CallToolResult["content"] = [];
  if (altText) content.push({ type: "text", text: truncate(altText) });
  content.push({ type: "image", data: base64, mimeType });
  return new RawToolResult({ content });
}

export function errorResult(e: unknown): CallToolResult {
  const { code, message, suggestions } = toToolError(e);
  let text = `Error [${code}]: ${message}`;
  if (suggestions && suggestions.length > 0) {
    text += `\nSuggestions: ${suggestions.join(", ")}`;
  }
  return { content: [{ type: "text", text }], isError: true };
}
