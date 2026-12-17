/**
 * Addresses Lapboard never mails (docs/spec/accounts.md, "Mail abuse"): carriers' email-to-SMS
 * gateways (a mail there becomes a text to a stranger's phone) and throwaway-inbox services.
 * Sign-up and email change refuse them, and the outbox drops anything addressed to them.
 * A domain matches itself and its subdomains (mms.att.net matches att.net's gateways only
 * when listed; listing a parent here would block the carrier's ordinary mail too).
 */

/** Email-to-SMS/MMS gateways (US and common international carriers). */
export const SMS_GATEWAYS = [
  "vtext.com", "vzwpix.com", "mypixmessages.com", "txt.att.net", "mms.att.net", "tmomail.net",
  "messaging.sprintpcs.com", "pm.sprint.com", "sms.myboostmobile.com", "myboostmobile.com",
  "mms.cricketwireless.net", "sms.cricketwireless.net", "mymetropcs.com", "metropcs.sms.us",
  "msg.fi.google.com", "text.republicwireless.com", "email.uscc.net", "mms.uscc.net",
  "vmobl.com", "vmpix.com", "sms.mycricket.com", "mmst5.tracfone.com", "txt.bell.ca",
  "txt.bellmobility.ca", "pcs.rogers.com", "msg.telus.com", "sms.mtsmobility.com",
  "text.mtsmobility.com", "vmobile.ca", "txt.windmobile.ca", "sms.sasktel.com",
  "page.nextel.com", "messaging.nextel.com", "cingularme.com", "mobile.celloneusa.com",
  "sms.alltelwireless.com", "message.alltel.com", "text.wireless.alltel.com", "qwestmp.com",
  "sms.ntwls.net", "sms.edgewireless.com", "cellcom.quiktxt.com", "mailmymobile.net",
  "tmomail.com", "smtext.com", "vtext.net", "sms.3rivers.net", "mobile.mycingular.com",
  "sms.orange.pl", "text.plusgsm.pl", "esms.nu", "sms.tim.it",
  "sms.vodafone.it", "o2imail.co.uk", "mmail.co.uk", "txt.voice.google.com",
  "sms.t-mobile.at", "t-mobile-sms.de", "vodafone-sms.de", "smsmail.eplus.de", "gin.nl",
  "mobiletxt.ca", "sms.wirefree.informe.ca", "smsmail.lmt.lv", "sms.emt.ee", "sms.mobitel.lk",
  "sms.co.za", "voda.co.za", "mtnmobile.co.za", "sms.uboot.com", "sms.webtext.com",
];

/** Throwaway / temporary inbox services (the common ones; not exhaustive). */
export const DISPOSABLE = [
  "mailinator.com", "mailinator.net", "mailinator2.com", "guerrillamail.com", "guerrillamail.net",
  "guerrillamail.org", "guerrillamail.biz", "guerrillamail.de", "guerrillamailblock.com", "sharklasers.com",
  "grr.la", "pokemail.net", "spam4.me", "10minutemail.com", "10minutemail.net", "10minutemail.co.uk",
  "20minutemail.com", "temp-mail.org", "temp-mail.io", "tempmail.com", "tempmail.net", "tempmail.dev",
  "tempmailo.com", "tempmail.plus", "tempr.email", "tmpmail.org", "tmpmail.net", "tmpeml.com",
  "throwawaymail.com", "trashmail.com", "trashmail.net", "trashmail.de", "trashmail.me", "trash-mail.com",
  "yopmail.com", "yopmail.net", "yopmail.fr", "cool.fr.nf", "jetable.org", "getnada.com", "nada.email",
  "dispostable.com", "maildrop.cc", "mailnesia.com", "mailcatch.com", "mintemail.com", "mohmal.com",
  "emailondeck.com", "fakeinbox.com", "fakemail.net", "fakemailgenerator.com", "getairmail.com",
  "spamgourmet.com", "spambox.us", "spamex.com", "mytemp.email", "mailpoof.com", "moakt.com",
  "moakt.cc", "tempinbox.com", "inboxkitten.com", "burnermail.io", "33mail.com", "anonaddy.me",
  "discard.email", "discardmail.com", "dropmail.me", "emailfake.com", "email-fake.com", "fexpost.com",
  "fexbox.org", "harakirimail.com", "incognitomail.org", "linshiyouxiang.net", "mail.tm", "mail.gw",
  "mail7.io", "mailtemp.net", "minuteinbox.com", "mvrht.com", "my10minutemail.com", "nwytg.net",
  "one-time.email", "onetimemail.org", "owlymail.com", "qq.cm", "rcpt.at", "smailpro.com",
  "spamdecoy.net", "temp-inbox.com", "tempail.com", "tempmailaddress.com", "tempsky.com",
  "tenminutemail.com", "tm2mail.com", "trbvm.com", "wegwerfmail.de", "wegwerfmail.net",
  "byom.de", "einrot.com", "zehnminutenmail.de", "luxusmail.org", "mailforspam.com", "mailslite.com",
  "emltmp.com", "laafd.com", "vintomaper.com", "dpptd.com", "cyclelove.cc", "1secmail.com",
  "1secmail.net", "1secmail.org", "kzccv.com", "qiott.com", "wuuvo.com", "icznn.com", "ezztt.com",
  "xojxe.com", "yoggm.com", "txcct.com", "esiix.com", "vjuum.com", "mailto.plus", "fexpost.com",
  "rover.info", "chitthi.in", "inboxbear.com", "tempmailin.com", "mailsac.com", "anonbox.net",
  "deadaddress.com", "e4ward.com", "mailexpire.com", "mailmoat.com", "mailnull.com", "meltmail.com",
  "nomail.xl.cx", "nospam.ze.tc", "nowmymail.com", "objectmail.com", "proxymail.eu", "rppkn.com",
  "spamfree24.org", "spamherelots.com", "spamhole.com", "spaml.com", "tempemail.net", "tempomail.fr",
  "temporaryemail.net", "temporaryinbox.com", "thankyou2010.com", "trashymail.com", "wh4f.org",
];

const SET = new Set([...SMS_GATEWAYS, ...DISPOSABLE].map((d) => d.toLowerCase()));

/** The domain part of an address, lowercased (no IDN handling: those are punycode already). */
export const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase().replace(/\.$/, "");

/** "sms" for a text-message gateway, "disposable" for a throwaway inbox, null when fine. */
export function blockedDomain(email: string): "sms" | "disposable" | null {
  let d = domainOf(email);
  while (d.includes(".")) {
    if (SET.has(d)) return SMS_GATEWAYS.includes(d) ? "sms" : "disposable";
    d = d.slice(d.indexOf(".") + 1);
  }
  return null;
}

export const BLOCKED_DOMAIN_MESSAGE =
  "Use a regular email address: Lapboard doesn't send to text-message gateways or throwaway inboxes.";

