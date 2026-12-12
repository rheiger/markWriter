import { expect, it } from 'vitest'
import { PlantUmlBudget } from './plantumlBudget'

it('enforces per-fence and document byte limits without charging rejected inputs', () => {
  const budget = new PlantUmlBudget()
  const limit = 8192
  expect(budget.admit('a'.repeat(limit + 1))).toContain('input limit')
  expect(budget.admit('漢'.repeat(3000))).toContain('input limit')
  expect(budget.admit('a'.repeat(limit))).toBeUndefined()
  expect(budget.admit('a'.repeat(limit - 1))).toBeUndefined()
  expect(budget.admit('a'.repeat(2))).toContain('document budget')
  expect(budget.admit('a')).toBeUndefined()
  expect(budget.admit('a')).toContain('document budget')
})

it('admits four work attempts even after rejecting an oversized neighbor', () => {
  const budget = new PlantUmlBudget()
  expect(budget.admit('a'.repeat(16_385))).toContain('input limit')
  for (let index = 0; index < 4; index++) expect(budget.admit('nonempty chart')).toBeUndefined()
  expect(budget.admit('later chart')).toContain('document budget')
})
