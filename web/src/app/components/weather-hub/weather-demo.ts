import { DEFAULT_PLACE, WeatherService } from '../../core/weather.service';
import sample from './sample-forecast.json';

// Recorded Open-Meteo forecast for San Francisco. Keep the city's civil dates
// and millimetres of rain intact, just as the live endpoint does.
export function sampleForecast(service: WeatherService, units: 'metric' | 'imperial') {
  const imperial = units === 'imperial';
  if (!imperial) return service.fromForecastSeries(DEFAULT_PLACE, sample, false);

  function convert(fields: Record<string, unknown>) {
    return Object.fromEntries(Object.entries(fields).map(([key, value]) => {
      const temperature = /temperature|dew_point/.test(key);
      if (!temperature && !/wind_speed|wind_gusts/.test(key)) return [key, value];
      const toImperial = (n: number | null) => n == null ? null : temperature ? n * 1.8 + 32 : n * 0.621371;
      return [key, Array.isArray(value) ? value.map(toImperial) : toImperial(value as number)];
    }));
  }
  return service.fromForecastSeries(DEFAULT_PLACE, {
    current: convert(sample.current), hourly: convert(sample.hourly), daily: convert(sample.daily),
  }, true);
}
