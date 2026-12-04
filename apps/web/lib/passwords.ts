/** Passwords people pick first. A small list on purpose: length does most of the work. */
const COMMON = new Set(
  `password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword 1234567890 12345678910 123456789a
  0123456789 9876543210 1111111111 0000000000 1234512345 1q2w3e4r5t 1qaz2wsx3edc qwertyuiop qwerty1234 qwerty12345 qwerty123456
  asdfghjkl; asdfghjkl1 zxcvbnm123 iloveyou12 iloveyou123 letmein123 welcome123 welcome1234 changeme12 changeme123 administrator
  admin12345 admin123456 adminadmin trustno1234 football12 football123 baseball12 baseball123 sunshine12 princess12 dragon1234
  monkey1234 starwars12 superman12 batman1234 michael123 jennifer12 charlie123 liverpool1 chelsea123 computer12 internet12
  lapboard12 lapboard123 trackaddict racecar123 racecar1234 nurburgring motorsport porsche911 mustang123 corvette12 lapboard1
  abcdefghij abcd123456 aaaaaaaaaa qazwsxedcr 123qweasdzxc zaq12wsxcde`
    .split(/\s+/)
    .filter(Boolean),
);

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 1024;

/** Why a new password is refused, or null. */
export function passwordProblem(pw: string, email?: string): string | null {
  if (pw.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (pw.length > PASSWORD_MAX) return "That password is too long.";
  const low = pw.toLowerCase();
  if (COMMON.has(low)) return "That password is too common. Pick another.";
  if (new Set(pw).size < 5) return "Use a password with more different characters.";
  const local = email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 4 && low.includes(local)) return "Don't use your email address in the password.";
  return null;
}
