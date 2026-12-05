export interface WindowMetrics {
  width: number;
  height: number;
  fontScale?: number;
}

export interface ResponsiveDimensions {
  width: number;
  height: number;
  fontScale: number;
  isNarrow: boolean;
  isSmallScreen: boolean;
  isCompact: boolean;
  isTablet: boolean;
  widthScale: number;
  heightScale: number;
  scaleWidth: (size: number) => number;
  scaleHeight: (size: number) => number;
  scaleFont: (size: number, factor?: number) => number;
  nav: {
    capsuleHeight: number;
    capsulePadding: number;
    tabItemMinHeight: number;
    fabSize: number;
    iconSize: number;
    labelFontSize: number;
    horizontalMargin: number;
    gap: number;
    blurMaskExtra: number;
  };
  header: {
    minHeight: number;
    titleFontSize: number;
    titleLineHeight: number;
    horizontalPadding: number;
    actionGap: number;
    iconBtnSize: number;
    iconBtnIconSize: number;
  };
  tabs: {
    pillTrackMinHeight: number;
    pillBtnMinHeight: number;
    pillFontSize: number;
    pillBadgeMinSize: number;
    pillBadgeFontSize: number;
    pillPaddingH: number;
    segmentedMinHeight: number;
  };
  card: {
    marginHorizontal: number;
    marginBottom: number;
    logoSize: number;
    titleFontSize: number;
    bidFontSize: number;
    badgeFontSize: number;
    badgePaddingH: number;
    badgePaddingV: number;
    innerPadH: number;
    innerPadV: number;
    rowGap: number;
    colGap: number;
    dataLabelSize: number;
    dataValSize: number;
    ctaMinHeight: number;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes device-adaptive layout dimensions from reactive window metrics.
 * Avoids rigid fixed dimensions so cards, tabs, headers, and navigation bars
 * scale smoothly across narrow phones, large phones, tablets, and font-scale settings.
 */
export function getResponsiveDimensions(metrics: WindowMetrics): ResponsiveDimensions {
  const width = metrics.width > 0 ? metrics.width : 390;
  const height = metrics.height > 0 ? metrics.height : 844;
  const fontScale = metrics.fontScale && metrics.fontScale > 0 ? metrics.fontScale : 1;

  const isNarrow = width < 360;
  const isSmallScreen = height < 720;
  const isCompact = width < 375 || height < 740;
  const isTablet = width >= 600;

  const widthScale = clamp(width / 390, 0.82, 1.15);
  const heightScale = clamp(height / 844, 0.82, 1.12);

  const scaleWidth = (size: number) => Math.round(size * widthScale);
  const scaleHeight = (size: number) => Math.round(size * heightScale);
  const scaleFont = (size: number, factor = 0.5) =>
    Math.round((size + (widthScale - 1) * size * factor) * 10) / 10;

  // Dynamic floating bottom navigation bar metrics
  const capsuleHeight = Math.round(
    clamp(Math.min(height * 0.068, width * 0.145), 48, 58),
  );
  const capsulePadding = isNarrow ? 4 : 5;
  const tabItemMinHeight = capsuleHeight - capsulePadding * 2;
  const fabSize = capsuleHeight;
  const navIconSize = Math.round(clamp(capsuleHeight * 0.34, 17, 20));
  const navLabelFontSize = isNarrow ? 9.5 : clamp(scaleFont(10.2, 0.4), 9.5, 11);
  const horizontalMargin = Math.round(clamp(width * 0.032, 8, 16));
  const navGap = Math.round(clamp(width * 0.022, 6, 10));
  const blurMaskExtra = capsuleHeight + 28;

  // Dynamic top header metrics
  const headerMinHeight = Math.round(clamp(height * 0.06, 44, 54));
  const titleFontSize = Math.round(clamp(width * 0.068, 22, 28));
  const titleLineHeight = Math.round(titleFontSize * 1.18);
  const headerHorizontalPadding = Math.round(clamp(width * 0.04, 12, 16));
  const actionGap = isNarrow ? 6 : 8;
  const iconBtnSize = Math.round(clamp(width * 0.105, 38, 44));
  const iconBtnIconSize = Math.round(clamp(iconBtnSize * 0.42, 16, 18));

  // Dynamic pill & segmented tabs metrics
  const pillTrackMinHeight = Math.round(clamp(width * 0.09, 32, 36));
  const pillBtnMinHeight = pillTrackMinHeight - 6;
  const pillFontSize = clamp(scaleFont(11.2, 0.45), 10, 12);
  const pillBadgeMinSize = Math.round(clamp(pillTrackMinHeight * 0.5, 15, 18));
  const pillBadgeFontSize = clamp(scaleFont(9.5, 0.35), 8.5, 10.5);
  const pillPaddingH = Math.round(clamp(width * 0.018, 4, 8));
  const segmentedMinHeight = Math.round(clamp(width * 0.092, 34, 38));

  // Dynamic card & inner data grid metrics
  const marginHorizontal = Math.round(clamp(width * 0.038, 12, 16));
  const marginBottom = Math.round(clamp(height * 0.016, 12, 14));
  const logoSize = Math.round(clamp(width * 0.108, 36, 44));
  const cardTitleFontSize = clamp(scaleFont(16, 0.5), 14.5, 17);
  const bidFontSize = clamp(scaleFont(12.5, 0.4), 11.5, 13);
  const badgeFontSize = clamp(scaleFont(10, 0.3), 9.5, 10.5);
  const badgePaddingH = Math.round(clamp(width * 0.017, 5, 7.5));
  const badgePaddingV = clamp(scaleWidth(3.5), 2.5, 3.5);
  const innerPadH = Math.round(clamp(width * 0.033, 10, 14));
  const innerPadV = Math.round(clamp(height * 0.015, 10, 13));
  const rowGap = Math.round(clamp(height * 0.016, 10, 14));
  const colGap = Math.round(clamp(width * 0.019, 6, 8));
  const dataLabelSize = clamp(scaleFont(11.2, 0.45), 10, 11.5);
  const dataValSize = clamp(scaleFont(12.2, 0.45), 11, 12.5);
  const ctaMinHeight = Math.round(clamp(height * 0.04, 30, 34));

  return {
    width,
    height,
    fontScale,
    isNarrow,
    isSmallScreen,
    isCompact,
    isTablet,
    widthScale,
    heightScale,
    scaleWidth,
    scaleHeight,
    scaleFont,
    nav: {
      capsuleHeight,
      capsulePadding,
      tabItemMinHeight,
      fabSize,
      iconSize: navIconSize,
      labelFontSize: navLabelFontSize,
      horizontalMargin,
      gap: navGap,
      blurMaskExtra,
    },
    header: {
      minHeight: headerMinHeight,
      titleFontSize,
      titleLineHeight,
      horizontalPadding: headerHorizontalPadding,
      actionGap,
      iconBtnSize,
      iconBtnIconSize,
    },
    tabs: {
      pillTrackMinHeight,
      pillBtnMinHeight,
      pillFontSize,
      pillBadgeMinSize,
      pillBadgeFontSize,
      pillPaddingH,
      segmentedMinHeight,
    },
    card: {
      marginHorizontal,
      marginBottom,
      logoSize,
      titleFontSize: cardTitleFontSize,
      bidFontSize,
      badgeFontSize,
      badgePaddingH,
      badgePaddingV,
      innerPadH,
      innerPadV,
      rowGap,
      colGap,
      dataLabelSize,
      dataValSize,
      ctaMinHeight,
    },
  };
}

/** Computes IPO logo container size, corner radius, and fallback avatar font size matching IPO cards. */
export function getIpoCardLogoMetrics(baseLogoSize: number) {
  const size = Math.round(baseLogoSize * 1.15);
  return {
    size,
    radius: Math.round(size * 0.27),
    avatarFontSize: Math.round(size * 0.34),
  };
}
