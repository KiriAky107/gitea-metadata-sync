/** Publishing to a less restrictive destination requires its exact URL in
 * the caller workflow. Never infer consent from mirror status alone. */
export function checkVisibility(source: { private: boolean }, dest: { private: boolean },
                                destination: string, publishTo?: string) {
  if (typeof source.private !== 'boolean' || typeof dest.private !== 'boolean')
    throw Error('Cannot determine repository visibility')
  if (source.private && !dest.private && publishTo !== destination)
    throw Error('Refusing private to public mirroring. Check destination visibility and publish-to.')
}
