import { RequestHandler } from 'express';

const EXCLUDED_BROWSER =
  /(?:Edg|EdgA|EdgiOS|OPR|Opera|SamsungBrowser|Firefox|FxiOS|Brave|Vivaldi|DuckDuckGo|YaBrowser|UCBrowser|Electron|;\s*wv\b)/i;

export const requireChromeStudentBrowser: RequestHandler = (req, res, next) => {
  const userAgent = req.get('user-agent') || '';
  const brands = req.get('sec-ch-ua') || '';
  const chromeUserAgent = /\b(?:Chrome|CriOS)\/[\d.]+/i.test(userAgent);
  const brandedChrome = /"Google Chrome";v="[\d.]+"/i.test(brands);

  if (!chromeUserAgent || EXCLUDED_BROWSER.test(userAgent) || (brands && !brandedChrome)) {
    res.status(403).json({
      success: false,
      code: 'UNSUPPORTED_BROWSER',
      message: 'Please open this Student Portal in Google Chrome.',
    });
    return;
  }

  next();
};