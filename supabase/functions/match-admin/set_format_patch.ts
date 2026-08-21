// Reference copy of the set-format handling added to match-admin/index.ts.
// Kept alongside the function so the validation rules are reviewable on their
// own; index.ts contains the same logic inline.

export function setFormatPatch(body: any) {
  const patch: Record<string, unknown> = {}

  if ('bestOf' in body) {
    const bestOf = Number(body.bestOf)
    if (![1, 3, 5].includes(bestOf)) throw new Error('Best of must be 1, 3 or 5')
    patch.best_of = bestOf
  }
  if ('pointsToWin' in body) {
    const points = Number(body.pointsToWin)
    if (!Number.isInteger(points) || points < 1 || points > 99) throw new Error('Points to win must be a whole number between 1 and 99')
    patch.points_to_win = points
  }
  if ('decidingPoints' in body) {
    const points = Number(body.decidingPoints)
    if (!Number.isInteger(points) || points < 1 || points > 99) throw new Error('Deciding points must be a whole number between 1 and 99')
    patch.deciding_points = points
  }
  if ('pointsCap' in body) {
    if (body.pointsCap === null || body.pointsCap === '') {
      patch.points_cap = null
    } else {
      const cap = Number(body.pointsCap)
      if (!Number.isInteger(cap) || cap < 1 || cap > 99) throw new Error('Cap must be a whole number between 1 and 99')
      patch.points_cap = cap
    }
  }

  // A cap below the target would end every set instantly, so reject the pair
  // whenever both sides of the comparison are being set together.
  const cap = patch.points_cap as number | null | undefined
  const toWin = patch.points_to_win as number | undefined
  const deciding = patch.deciding_points as number | undefined
  if (cap != null && toWin != null && cap < toWin) throw new Error('Cap must be at least the points to win')
  if (cap != null && deciding != null && cap < deciding) throw new Error('Cap must be at least the deciding points')

  return patch
}
