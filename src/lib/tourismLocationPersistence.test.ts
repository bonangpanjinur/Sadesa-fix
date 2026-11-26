import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/187_20261126123900_tourism_coordinate_precedence.sql'),
  'utf8',
);
const functionBody = migration.match(
  /CREATE OR REPLACE FUNCTION public\.sync_tourism_village_location\(\)[\s\S]*?BEGIN([\s\S]*?)RETURN NEW;/i,
)?.[1];

describe('tourism coordinate persistence', () => {
  it('preserves coordinates submitted from the destination pin before parsing the maps URL', () => {
    expect(functionBody).toBeDefined();
    const explicitCoordinateBranch = functionBody!.indexOf(
      'IF NEW.location_lat IS NOT NULL AND NEW.location_lng IS NOT NULL THEN',
    );
    const urlFallback = functionBody!.indexOf('v_match := regexp_match(NEW.google_maps_url');

    expect(explicitCoordinateBranch).toBeGreaterThanOrEqual(0);
    expect(urlFallback).toBeGreaterThan(explicitCoordinateBranch);
    expect(functionBody!.slice(explicitCoordinateBranch, urlFallback)).not.toMatch(
      /NEW\.location_(?:lat|lng)\s*:=/i,
    );
  });

  it('rejects out-of-range explicit coordinates and retains URL parsing as the fallback', () => {
    expect(functionBody).toContain('NEW.location_lat < -90 OR NEW.location_lat > 90');
    expect(functionBody).toContain('NEW.location_lng < -180 OR NEW.location_lng > 180');
    expect(functionBody).toContain("RAISE EXCEPTION 'Tourism coordinates are outside the valid range'");
    expect(functionBody).toContain("NEW.location_lat := v_match[1]::numeric");
    expect(functionBody).toContain("NEW.location_lng := v_match[2]::numeric");
    expect(migration).toContain("RAISE EXCEPTION 'A valid Google Maps location is required for every tourism destination'");
  });
});
