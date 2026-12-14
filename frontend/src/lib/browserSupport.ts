interface UserAgentData {
  brands: Array<{ brand: string; version: string }>;
}

interface ChromeAwareNavigator extends Navigator {
  userAgentData?: UserAgentData;
  brave?: {
    isBrave?: () => Promise<boolean>;
  };
}

const UNSUPPORTED_BROWSER_MESSAGE =
  'SmartAttend attendance scanning is available only in Google Chrome. Please open this link in Chrome.';

/**
 * Browser branding can be spoofed, so this is a fail-closed UI gate, not a security boundary.
 * iOS Chrome is identified by its CriOS token because iOS does not expose Chromium client hints.
 */
export async function isGoogleChromeBrowser(browserNavigator: Navigator): Promise<boolean> {
  const navigatorWithBranding = browserNavigator as ChromeAwareNavigator;
  const userAgent = navigatorWithBranding.userAgent;
  const isIOS =
    /iPhone|iPad|iPod/i.test(userAgent)
    || (navigatorWithBranding.platform === 'MacIntel' && navigatorWithBranding.maxTouchPoints > 1);
  const excludedBrowser =
    /(?:Edg|EdgA|EdgiOS|OPR|Opera|SamsungBrowser|Firefox|FxiOS|Brave|Vivaldi|DuckDuckGo|YaBrowser|UCBrowser|Electron|;\s*wv\b)/i;

  if (excludedBrowser.test(userAgent)) return false;

  if ('brave' in navigatorWithBranding) {
    const isBrave = navigatorWithBranding.brave?.isBrave;
    if (typeof isBrave !== 'function') return false;
    try {
      if (await isBrave.call(navigatorWithBranding.brave)) return false;
    } catch {
      return false;
    }
  }

  if (isIOS) return /\bCriOS\/[\d.]+/i.test(userAgent);
  if (!/\bChrome\/[\d.]+/i.test(userAgent)) return false;

  const brands = navigatorWithBranding.userAgentData?.brands;
  return brands
    ? brands.some(({ brand }) => brand.toLowerCase() === 'google chrome')
    : true;
}

export { UNSUPPORTED_BROWSER_MESSAGE };
