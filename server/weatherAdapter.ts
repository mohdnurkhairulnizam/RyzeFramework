import { z } from "zod";

export const OPEN_METEO_PROVIDER = "open-meteo" as const;
export const OPEN_METEO_FORECAST_ORIGIN = "https://api.open-meteo.com" as const;
export const OPEN_METEO_GEOCODING_ORIGIN = "https://geocoding-api.open-meteo.com" as const;
const MAX_RESPONSE_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 8_000;

const weatherInputSchema = z.object({
  location: z.string().trim().min(2).max(120).refine(value => !/[\u0000-\u001f\u007f]/.test(value) && !/:\/\//.test(value), "Location contains unsupported characters."),
  countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/).optional(),
}).strict();

const geocodingResultSchema = z.object({
  results: z.array(z.object({
    name: z.string().min(1).max(120),
    latitude: z.number().finite().gte(-90).lte(90),
    longitude: z.number().finite().gte(-180).lte(180),
    timezone: z.string().min(1).max(120).optional(),
    country: z.string().max(120).optional(),
    country_code: z.string().regex(/^[A-Za-z]{2}$/).optional(),
    admin1: z.string().max(120).optional(),
  }).passthrough()).max(10).optional(),
}).passthrough();

const forecastSchema = z.object({
  latitude: z.number().finite().gte(-90).lte(90),
  longitude: z.number().finite().gte(-180).lte(180),
  timezone: z.string().min(1).max(120),
  current: z.object({
    time: z.string().min(1).max(64),
    temperature_2m: z.number().finite(),
    relative_humidity_2m: z.number().finite().gte(0).lte(100),
    apparent_temperature: z.number().finite(),
    is_day: z.number().int().gte(0).lte(1),
    precipitation: z.number().finite().gte(0),
    weather_code: z.number().int().gte(0).lte(99),
    wind_speed_10m: z.number().finite().gte(0),
  }).passthrough(),
  current_units: z.object({
    temperature_2m: z.string().max(20),
    relative_humidity_2m: z.string().max(20),
    apparent_temperature: z.string().max(20),
    precipitation: z.string().max(20),
    wind_speed_10m: z.string().max(20),
  }).passthrough(),
}).passthrough();

export type WeatherInput = z.infer<typeof weatherInputSchema>;
export type WeatherResult = {
  provider: typeof OPEN_METEO_PROVIDER;
  location: { name: string; country?: string; admin1?: string; latitude: number; longitude: number; timezone: string };
  current: {
    time: string;
    temperature: number;
    temperatureUnit: string;
    apparentTemperature: number;
    relativeHumidity: number;
    precipitation: number;
    weatherCode: number;
    weatherDescription: string;
    windSpeed: number;
    windSpeedUnit: string;
    isDay: boolean;
  };
  source: "open-meteo";
  note: string;
};

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export class WeatherAdapterError extends Error {
  constructor(public readonly code: "invalid_location" | "not_found" | "provider_unavailable" | "invalid_provider_response" | "response_too_large", message: string) {
    super(message);
    this.name = "WeatherAdapterError";
  }
}

function weatherDescription(code: number): string {
  if (code === 0) return "clear sky";
  if ([1, 2, 3].includes(code)) return "partly cloudy";
  if ([45, 48].includes(code)) return "foggy";
  if ([51, 53, 55, 56, 57].includes(code)) return "drizzle";
  if ([61, 63, 65, 66, 67].includes(code)) return "rain";
  if ([71, 73, 75, 77].includes(code)) return "snow";
  if ([80, 81, 82].includes(code)) return "rain showers";
  if ([85, 86].includes(code)) return "snow showers";
  if ([95, 96, 99].includes(code)) return "thunderstorm";
  return "unknown conditions";
}

function safeProviderError(response: Response): WeatherAdapterError {
  return new WeatherAdapterError("provider_unavailable", `The approved ${OPEN_METEO_PROVIDER} weather provider returned HTTP ${response.status}.`);
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const declaredLength = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
    throw new WeatherAdapterError("response_too_large", "The approved weather provider response exceeded the size limit.");
  }
  const body = await response.text();
  if (Buffer.byteLength(body, "utf8") > MAX_RESPONSE_BYTES) {
    throw new WeatherAdapterError("response_too_large", "The approved weather provider response exceeded the size limit.");
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new WeatherAdapterError("invalid_provider_response", "The approved weather provider returned invalid JSON.");
  }
}

async function requestJson(fetchImpl: FetchLike, url: URL): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { method: "GET", headers: { Accept: "application/json" }, signal: controller.signal });
    if (!response.ok) throw safeProviderError(response);
    return await readBoundedJson(response);
  } catch (error) {
    if (error instanceof WeatherAdapterError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new WeatherAdapterError("provider_unavailable", "The approved weather provider did not respond within the time limit.");
    }
    throw new WeatherAdapterError("provider_unavailable", "The approved weather provider could not be reached.");
  } finally {
    clearTimeout(timer);
  }
}

function buildGeocodingUrl(input: WeatherInput): URL {
  const url = new URL("/v1/search", OPEN_METEO_GEOCODING_ORIGIN);
  const normalizedLocation = input.location.toUpperCase() === "UK" || input.location.toUpperCase() === "U.K."
    ? "United Kingdom"
    : input.location;
  url.searchParams.set("name", normalizedLocation);
  url.searchParams.set("count", "1");
  url.searchParams.set("language", "en");
  url.searchParams.set("format", "json");
  if (input.countryCode) url.searchParams.set("countryCode", input.countryCode.toUpperCase());
  return url;
}

function buildForecastUrl(location: { latitude: number; longitude: number; timezone?: string }): URL {
  const url = new URL("/v1/forecast", OPEN_METEO_FORECAST_ORIGIN);
  url.searchParams.set("latitude", String(location.latitude));
  url.searchParams.set("longitude", String(location.longitude));
  url.searchParams.set("current", "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m");
  url.searchParams.set("timezone", location.timezone ?? "auto");
  url.searchParams.set("temperature_unit", "celsius");
  url.searchParams.set("wind_speed_unit", "kmh");
  return url;
}

export function validateWeatherInput(value: unknown): WeatherInput {
  return weatherInputSchema.parse(value);
}

export function createOpenMeteoWeatherAdapter(fetchImpl: FetchLike = fetch) {
  return async (rawInput: unknown): Promise<WeatherResult> => {
    const input = validateWeatherInput(rawInput);
    const geocoding = geocodingResultSchema.safeParse(await requestJson(fetchImpl, buildGeocodingUrl(input)));
    if (!geocoding.success) throw new WeatherAdapterError("invalid_provider_response", "The approved weather provider returned an unexpected location response.");
    const match = geocoding.data.results?.[0];
    if (!match) throw new WeatherAdapterError("not_found", `No weather location matched "${input.location}".`);

    const forecast = forecastSchema.safeParse(await requestJson(fetchImpl, buildForecastUrl(match)));
    if (!forecast.success) throw new WeatherAdapterError("invalid_provider_response", "The approved weather provider returned an unexpected forecast response.");
    const current = forecast.data.current;
    return {
      provider: OPEN_METEO_PROVIDER,
      location: { name: match.name, ...(match.country ? { country: match.country } : {}), ...(match.admin1 ? { admin1: match.admin1 } : {}), latitude: forecast.data.latitude, longitude: forecast.data.longitude, timezone: forecast.data.timezone },
      current: {
        time: current.time,
        temperature: current.temperature_2m,
        temperatureUnit: forecast.data.current_units.temperature_2m,
        apparentTemperature: current.apparent_temperature,
        relativeHumidity: current.relative_humidity_2m,
        precipitation: current.precipitation,
        weatherCode: current.weather_code,
        weatherDescription: weatherDescription(current.weather_code),
        windSpeed: current.wind_speed_10m,
        windSpeedUnit: forecast.data.current_units.wind_speed_10m,
        isDay: current.is_day === 1,
      },
      source: OPEN_METEO_PROVIDER,
      note: "Current conditions from the approved Open-Meteo adapter; no credentials were used or retained.",
    };
  };
}
