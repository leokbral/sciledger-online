/**
 * Test helper: wraps a mocked Mongoose finder so the code under test can chain
 * `.select('+secretField')` (needed for fields marked `select: false`) and the
 * test can assert which projection was requested.
 *
 * Usage inside vi.mock: `findOne: selectable(mocks.findOne, mocks.select)`.
 */
export function selectable<Args extends unknown[], Result>(
	finder: (...args: Args) => Result,
	onSelect?: (projection: unknown) => void
) {
	return (...args: Args) => {
		const result = finder(...args);
		return {
			select(projection: unknown) {
				onSelect?.(projection);
				return Promise.resolve(result);
			},
			then<T1 = Awaited<Result>, T2 = never>(
				resolve?: ((value: Awaited<Result>) => T1 | PromiseLike<T1>) | null,
				reject?: ((reason: unknown) => T2 | PromiseLike<T2>) | null
			) {
				return Promise.resolve(result).then(resolve, reject);
			}
		};
	};
}
