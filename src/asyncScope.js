/**
 * Generation gate so async loaders can ignore obsolete responses
 * after group switches, route changes, or logout.
 */
export function createGenerationGate() {
  let generation = 0;
  return {
    /** Begin a new scoped request; returns a token that becomes stale after invalidate/next. */
    begin() {
      const token = ++generation;
      return {
        isCurrent() {
          return token === generation;
        },
      };
    },
    /** Invalidate all in-flight scopes (group clear, logout, select another group). */
    invalidate() {
      generation += 1;
    },
  };
}
