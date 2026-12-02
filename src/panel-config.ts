import { existsSync, readFileSync, writeFileSync } from "node:fs";

export type PublicAiConfig = {
  baseUrl: string;
  model: string;
  visionModel: string;
  hasApiKey: boolean;
  ready: boolean;
};

export type AiConfigInput = {
  baseUrl: string;
  model: string;
  visionModel: string;
  apiKey: string;
  clearApiKey: boolean;
};

export class PanelConfigError extends Error {}

const KEYS = ["AI_BASE_URL", "AI_API_KEY", "AI_MODEL", "AI_VISION_MODEL"] as const;
type EnvKey = (typeof KEYS)[number];

function decodeValue(value: string) {
  const trimmed = value.trim();
  if (trimmed.length < 2) return trimmed;

  const quote = trimmed[0];
  if ((quote !== '"' && quote !== "'") || trimmed.at(-1) !== quote) return trimmed;
  const inner = trimmed.slice(1, -1);
  if (quote === "'") return inner;
  try {
    return JSON.parse(trimmed) as string;
  } catch {
    return inner.replace(/\\(["\\])/g, "$1");
  }
}

function readValues(filePath: string) {
  const values: Partial<Record<EnvKey, string>> = {};
  if (!existsSync(filePath)) return values;

  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*(AI_BASE_URL|AI_API_KEY|AI_MODEL|AI_VISION_MODEL)\s*=(.*)$/);
    if (match) values[match[1] as EnvKey] = decodeValue(match[2]);
  }
  return values;
}

function isConfigured(value: string | undefined, placeholder: string) {
  return !!value?.trim() && value.trim() !== placeholder;
}

export function getAiConfig(filePath: string): PublicAiConfig {
  const values = readValues(filePath);
  const hasApiKey = isConfigured(values.AI_API_KEY, "isi-api-key-9router");
  const hasModel = isConfigured(values.AI_MODEL, "isi-nama-model");
  const model = values.AI_MODEL?.trim() ?? "";
  const endpointValue = values.AI_BASE_URL?.trim() || "http://localhost:20128/v1";
  const hasEndpoint = URL.canParse(endpointValue) && /^https?:/i.test(endpointValue);
  return {
    baseUrl: endpointValue,
    model: model === "isi-nama-model" ? "" : model,
    visionModel: values.AI_VISION_MODEL?.trim() ?? "",
    hasApiKey,
    ready: hasApiKey && hasModel && hasEndpoint,
  };
}

function validate(input: AiConfigInput) {
  const baseUrl = input.baseUrl.trim();
  if (baseUrl.length > 2048) throw new PanelConfigError("Endpoint terlalu panjang.");
  let endpoint: URL;
  try {
    endpoint = new URL(baseUrl);
  } catch {
    throw new PanelConfigError("Masukkan endpoint API yang valid.");
  }
  if ((endpoint.protocol !== "http:" && endpoint.protocol !== "https:") || endpoint.username || endpoint.password) {
    throw new PanelConfigError("Endpoint harus memakai HTTP/HTTPS dan tidak boleh berisi kredensial.");
  }

  const model = input.model.trim();
  const visionModel = input.visionModel.trim();
  const apiKey = input.apiKey.trim();
  if (!model || model === "isi-nama-model") throw new PanelConfigError("Nama model utama wajib diisi.");
  if (model.length > 200 || visionModel.length > 200) throw new PanelConfigError("Nama model terlalu panjang.");
  if (/[\u0000-\u001f\u007f]/.test(model) || /[\u0000-\u001f\u007f]/.test(visionModel)) {
    throw new PanelConfigError("Nama model tidak valid.");
  }
  if (apiKey.length > 4096 || /[\u0000-\u001f\u007f]/.test(apiKey)) throw new PanelConfigError("API key tidak valid.");
  return { baseUrl, model, visionModel, apiKey };
}

export function saveAiConfig(filePath: string, input: AiConfigInput): PublicAiConfig {
  const valid = validate(input);
  const original = existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
  const newline = original.includes("\r\n") ? "\r\n" : "\n";
  const hadTrailingNewline = original.endsWith("\n");
  const lines = original ? original.split(/\r?\n/) : [];
  if (hadTrailingNewline) lines.pop();

  const updates: Partial<Record<EnvKey, string>> = {
    AI_BASE_URL: valid.baseUrl,
    AI_MODEL: valid.model,
    AI_VISION_MODEL: valid.visionModel,
  };
  if (valid.apiKey) updates.AI_API_KEY = valid.apiKey;
  else if (input.clearApiKey) updates.AI_API_KEY = "";

  for (const key of KEYS) {
    if (updates[key] === undefined) continue;
    const value = `${key}=${JSON.stringify(updates[key])}`;
    const pattern = new RegExp(`^\\s*${key}\\s*=`);
    let replaced = false;
    for (let index = 0; index < lines.length; index++) {
      if (pattern.test(lines[index])) {
        lines[index] = value;
        replaced = true;
      }
    }
    if (!replaced) lines.push(value);
  }

  const content = lines.join(newline) + (hadTrailingNewline || lines.length ? newline : "");
  writeFileSync(filePath, content, "utf8");
  return getAiConfig(filePath);
}
