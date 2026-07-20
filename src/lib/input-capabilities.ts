export interface SoftKeyboardEnvironment {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  userAgentDataMobile?: boolean;
  userAgentDataPlatform?: string;
}

/**
 * This only controls the visible soft-keyboard affordance.
 * Input itself must remain usable even when capability detection is wrong.
 */
export function shouldOfferSoftKeyboard({
  userAgent,
  platform,
  maxTouchPoints,
  userAgentDataMobile,
  userAgentDataPlatform,
}: SoftKeyboardEnvironment): boolean {
  const platformIdentity = `${platform} ${userAgentDataPlatform ?? ""}`;

  if (/Windows Phone|IEMobile/i.test(userAgent)) return true;
  if (/Windows|Win32|Win64|WinCE/i.test(`${userAgent} ${platformIdentity}`)) {
    return false;
  }

  const isMobileUserAgent =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|Opera Mini|Mobi|Tablet/i.test(
      userAgent
    );
  const isIPadOS =
    maxTouchPoints > 1 &&
    /MacIntel|Macintosh|Mac OS X/i.test(`${userAgent} ${platformIdentity}`);

  return userAgentDataMobile === true || isMobileUserAgent || isIPadOS;
}
