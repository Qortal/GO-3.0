/** "December", and the year once it is another one. */
export function monthText(at: number, language: string, now = Date.now()) {
  const sent = new Date(at);
  return new Intl.DateTimeFormat(language, {
    month: 'long',
    ...(sent.getFullYear() === new Date(now).getFullYear()
      ? {}
      : { year: 'numeric' }),
  }).format(sent);
}

/** "27 December": how far back the list goes. */
export function dayText(at: number, language: string, now = Date.now()) {
  const sent = new Date(at);
  return new Intl.DateTimeFormat(language, {
    day: 'numeric',
    month: 'long',
    ...(sent.getFullYear() === new Date(now).getFullYear()
      ? {}
      : { year: 'numeric' }),
  }).format(sent);
}

/** The time of what was sent today, else its day; the month stands above. */
export function shortTimeText(at: number, language: string, now = Date.now()) {
  const sent = new Date(at);
  return new Intl.DateTimeFormat(
    language,
    sent.toDateString() === new Date(now).toDateString()
      ? { hour: 'numeric', minute: '2-digit' }
      : { day: 'numeric', month: 'short' }
  ).format(sent);
}
