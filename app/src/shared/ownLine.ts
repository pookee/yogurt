/** The speaker the mic's lines carry: the person using Yogurt */
export const ME_SPEAKER = 'me'

/**
 * The person using Yogurt said this line. The speaker decides; the track only says which audio it was heard on. The
 * mic's lines are theirs until they give one to someone else in the room (a corrected transcript), and a line heard on
 * the call is theirs once they say so.
 */
export const isOwnLine = (line: { track: string; speaker?: string | null }): boolean =>
  line.speaker === ME_SPEAKER || (line.track === 'me' && !line.speaker)
