import { describe, it, expect } from 'vitest';
import { titleFromAsk, guessCategory } from '../../src/lib/quick';

const cats = ['comercio', 'banco', 'salud', 'tramites', 'transporte', 'gastronomia', 'turismo', 'otro'];

describe('titleFromAsk', () => {
  it('usa la primera pregunta', () => {
    expect(titleFromAsk('¿Hay fila en BancoEstado? Voy en 20 minutos y necesito saber.')).toBe('¿Hay fila en BancoEstado?');
  });
  it('usa el texto completo si es corto', () => {
    expect(titleFromAsk('  ¿Está abierta la farmacia del centro  ')).toBe('¿Está abierta la farmacia del centro');
  });
  it('nunca supera 80 caracteres y respeta palabras', () => {
    const t = titleFromAsk('Necesito saber '.repeat(20));
    expect(t.length).toBeLessThanOrEqual(80);
    expect(t.endsWith('…')).toBe(true);
  });
  it('si la primera frase es muy corta usa la línea completa', () => {
    expect(titleFromAsk('Hola. ¿Hay gente en la playa?').length).toBeGreaterThanOrEqual(5);
  });
});

describe('guessCategory', () => {
  it('detecta temas por palabras', () => {
    expect(guessCategory('¿Hay mucha fila en BancoEstado?', cats)).toBe('banco');
    expect(guessCategory('¿Está abierta la farmacia?', cats)).toBe('salud');
    expect(guessCategory('¿Cuánta gente hay en la playa?', cats)).toBe('turismo');
    expect(guessCategory('¿Hay estacionamiento en el supermercado?', cats)).toBe('transporte');
  });
  it('usa "otro" si no reconoce nada', () => {
    expect(guessCategory('¿Mi perro sigue en la puerta?', cats)).toBe('otro');
  });
});
