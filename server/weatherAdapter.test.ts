import { describe, expect, it } from "vitest";
import { createOpenMeteoWeatherAdapter, WeatherAdapterError } from "./weatherAdapter";

function jsonResponse(value: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" }, ...init });
}

const location = {
  results: [{ name: "London", latitude: 51.5072, longitude: -0.1276, timezone: "Europe/London", country: "United Kingdom", country_code: "GB", admin1: "England" }],
};

const forecast = {
  latitude: 51.5072,
  longitude: -0.1276,
  timezone: "Europe/London",
  current: { time: "2026-12-03T14:00", temperature_2m: 8.2, relative_humidity_2m: 82, apparent_temperature: 6.1, is_day: 1, precipitation: 0, weather_code: 2, wind_speed_10m: 14.4 },
  current_units: { temperature_2m: "°C", relative_humidity_2m: "%", apparent_temperature: "°C", precipitation: "mm", wind_speed_10m: "km/h" },
};

describe("Open-Meteo weather adapter", () => {
  it("uses only the fixed geocoding and forecast origins and returns normalized current weather", async () => {
    const requests: string[] = [];
    const adapter = createOpenMeteoWeatherAdapter(async input => {
      requests.push(String(input));
      return requests.length === 1 ? jsonResponse(location) : jsonResponse(forecast);
    });

    const result = await adapter({ location: "London, UK", countryCode: "gb" });
    expect(result.provider).toBe("open-meteo");
    expect(result.location.name).toBe("London");
    expect(result.current.weatherDescription).toBe("partly cloudy");
    expect(new URL(requests[0]).origin).toBe("https://geocoding-api.open-meteo.com");
    expect(new URL(requests[0]).pathname).toBe("/v1/search");
    expect(new URL(requests[1]).origin).toBe("https://api.open-meteo.com");
    expect(new URL(requests[1]).pathname).toBe("/v1/forecast");
    expect(new URL(requests[1]).searchParams.get("current")).toContain("temperature_2m");
  });

  it("rejects arbitrary URL-like input before any provider request", async () => {
    const fetchMock = async () => { throw new Error("must not be called"); };
    await expect(createOpenMeteoWeatherAdapter(fetchMock)({ location: "https://internal.example" })).rejects.toThrow();
  });

  it("does not expose provider response bodies on HTTP failure", async () => {
    const adapter = createOpenMeteoWeatherAdapter(async () => new Response("secret provider diagnostics", { status: 503 }));
    await expect(adapter({ location: "London" })).rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(adapter({ location: "London" })).rejects.not.toThrow("secret provider diagnostics");
  });

  it("rejects oversized responses", async () => {
    const oversized = "x".repeat(65 * 1024);
    const adapter = createOpenMeteoWeatherAdapter(async () => new Response(oversized, { status: 200 }));
    await expect(adapter({ location: "London" })).rejects.toMatchObject({ code: "response_too_large" });
  });

  it("fails closed on malformed provider data and missing locations", async () => {
    const malformed = createOpenMeteoWeatherAdapter(async () => jsonResponse({ results: [{ name: "London" }] }));
    await expect(malformed({ location: "London" })).rejects.toMatchObject({ code: "invalid_provider_response" });

    const missing = createOpenMeteoWeatherAdapter(async () => jsonResponse({ results: [] }));
    await expect(missing({ location: "Atlantis" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("uses a bounded timeout and returns a safe adapter error", async () => {
    const adapter = createOpenMeteoWeatherAdapter(async (_input, init) => {
      await new Promise<void>((resolve, reject) => {
        if (init?.signal) {
          if (init.signal.aborted) reject(new DOMException("aborted", "AbortError"));
          else init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
        } else resolve();
      });
      throw new Error("unreachable");
    });
    await expect(adapter({ location: "London" })).rejects.toMatchObject({ code: "provider_unavailable" });
  }, 12_000);

  it("exports the safe error type for controlled callers", () => {
    expect(new WeatherAdapterError("not_found", "No match")).toBeInstanceOf(Error);
  });
});
