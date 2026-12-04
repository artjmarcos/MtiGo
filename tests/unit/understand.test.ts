import { describe, it, expect } from 'vitest';
import { understand, findPlace, findDeadline } from '../../src/lib/understand';

const at = (h: number, m = 0) => { const d = new Date(2026, 11, 4, h, m, 0, 0); return d; };

describe('lugar', () => {
  it('reconoce lugares comunes con su complemento', () => {
    expect(findPlace('¿Hay mucha fila en el BancoEstado del centro?')).toBe('BancoEstado del centro');
    expect(findPlace('necesito saber si está abierta la farmacia de la plaza antes de las 12')).toBe('Farmacia de la plaza');
    expect(findPlace('¿Cuánta gente hay en la playa?')).toBe('Playa');
  });
  it('reconoce nombres propios después de "en"', () => {
    expect(findPlace('¿Hay taco en Pucón Centro?')).toBe('Pucón Centro');
  });
  it('si no hay lugar claro no inventa', () => {
    expect(findPlace('¿Mi perro sigue ladrando?')).toBeUndefined();
  });
});

describe('plazo', () => {
  it('"antes de las 12" a las 10:00 → 120 min', () => {
    expect(findDeadline('antes de las 12', at(10))).toEqual({ minutes: 120, deadlineLabel: 'hasta las 12:00' });
  });
  it('"a las 3" a media mañana se entiende 15:00', () => {
    expect(findDeadline('lo necesito a las 3', at(10, 30))).toEqual({ minutes: 270, deadlineLabel: 'hasta las 15:00' });
  });
  it('"en 30 minutos", "en una hora", "urgente"', () => {
    expect(findDeadline('en 30 minutos', at(9)).minutes).toBe(30);
    expect(findDeadline('en una hora', at(9)).minutes).toBe(60);
    expect(findDeadline('es urgente', at(9)).minutes).toBe(30);
  });
  it('respeta el mínimo de 10 minutos y nunca supera 72 h', () => {
    expect(findDeadline('en 2 minutos', at(9)).minutes).toBe(10);
    expect(findDeadline('hasta las 9', at(9, 30)).minutes).toBeGreaterThan(0);
  });
  it('sin plazo no adivina', () => {
    expect(findDeadline('¿Hay fila?', at(9))).toEqual({});
  });
});

describe('understand', () => {
  it('saca lugar y plazo juntos', () => {
    expect(understand('¿Está abierta la farmacia de la plaza? lo necesito antes de las 12', at(10)))
      .toEqual({ place: 'Farmacia de la plaza', minutes: 120, deadlineLabel: 'hasta las 12:00' });
  });
});
