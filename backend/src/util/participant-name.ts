// Calendar titles and email addresses are not participant names.
export function participantName(value:unknown): string | undefined {
  if (typeof value !== 'string') return;
  const name = value.trim();
  if (!name || name.length > 160 || /[@\u0000-\u001f\u007f]/.test(name) ||
      /^(?:cloud calendars?(?: user)?|calendar user)$/i.test(name)) return;
  return name;
}

export function linkedName(account:any): string | undefined {
  const profile = participantName(account?.displayName);
  if (profile) return profile;
  for (const provider of ['google','microsoft','apple']) {
    const identity = account?.identities?.[provider];
    if (!identity?.id) continue;
    const name = participantName(identity.name) ?? participantName(identity.displayName);
    if (name) return name;
  }
  return undefined;
}
