/** The closed lists of the package equal their twins in the database schema (the package may not import `db/`, this test may). Row D10b decisions 2, 3, 4, 7, 9. */
import { describe, expect, test } from 'vitest';
import { SALARY_PERIODS as DB_SALARY_PERIODS, SENIORITIES as DB_SENIORITIES, TRACKS as DB_TRACKS, WORK_MODES as DB_WORK_MODES } from '../../db/schema/classifications.ts';
import { SALARY_PERIODS as CORE_SALARY_PERIODS } from '../core/rawPosting.ts';
import { CONFIDENCE_LOCATION, CONFIDENCE_STRUCTURED, CONFIDENCE_TITLE, EMISSION_FLOOR } from './confidence.ts';
import { EMPLOYMENT_TYPES, REMOTE_REGIONS, SALARY_PERIODS, SENIORITIES, TRACKS, WORK_MODES } from './types.ts';
import { FIELD_RULES_VERSION } from './version.ts';

describe('the closed lists equal the database lists', () => {
  test('SENIORITIES, TRACKS and WORK_MODES are the columns\' check lists, in the same order', () => {
    expect([...SENIORITIES]).toEqual([...DB_SENIORITIES]);
    expect([...TRACKS]).toEqual([...DB_TRACKS]);
    expect([...WORK_MODES]).toEqual([...DB_WORK_MODES]);
  });

  test('SALARY_PERIODS holds week, equals the core list and the column check list (migration 0008)', () => {
    expect(SALARY_PERIODS).toContain('week');
    expect([...SALARY_PERIODS]).toEqual([...CORE_SALARY_PERIODS]);
    expect([...SALARY_PERIODS]).toEqual([...DB_SALARY_PERIODS]);
  });

  test('the employment types are the spec Type filter, and the remote regions the closed vocabulary of the brief', () => {
    expect([...EMPLOYMENT_TYPES]).toEqual(['full_time', 'part_time', 'contract', 'internship']);
    expect([...REMOTE_REGIONS]).toEqual(['worldwide', 'europe', 'eu', 'emea', 'north-america', 'latin-america', 'americas', 'asia-pacific', 'middle-east-africa']);
  });
});

describe('the confidence constants', () => {
  test('structured 0.95, title 0.9, location 0.85, floor 0.8, in that order and never below the floor', () => {
    expect([CONFIDENCE_STRUCTURED, CONFIDENCE_TITLE, CONFIDENCE_LOCATION, EMISSION_FLOOR]).toEqual([0.95, 0.9, 0.85, 0.8]);
    for (const value of [CONFIDENCE_STRUCTURED, CONFIDENCE_TITLE, CONFIDENCE_LOCATION]) expect(value).toBeGreaterThanOrEqual(EMISSION_FLOOR);
    expect(CONFIDENCE_STRUCTURED).toBeGreaterThan(CONFIDENCE_TITLE);
    expect(CONFIDENCE_TITLE).toBeGreaterThan(CONFIDENCE_LOCATION);
  });

  test('the version label', () => {
    expect(FIELD_RULES_VERSION).toMatch(/^fields-[0-9]+$/);
  });
});
