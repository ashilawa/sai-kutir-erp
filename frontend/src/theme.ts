import { alpha, createTheme, darken, lighten } from '@mui/material';

/** Brand colours a society can pick from (Settings → Branding). Any hex colour also works. */
export const BRAND_COLORS = [
  { name: 'Indigo', value: '#3949ab' },
  { name: 'Teal', value: '#00897b' },
  { name: 'Ocean', value: '#1565c0' },
  { name: 'Plum', value: '#7b1fa2' },
  { name: 'Saffron', value: '#ef6c00' },
  { name: 'Forest', value: '#2e7d32' },
  { name: 'Crimson', value: '#c62828' },
  { name: 'Slate', value: '#455a64' },
];

const DEFAULT = '#3949ab';

export function createAppTheme(brand?: string) {
  const primary = /^#[0-9a-f]{6}$/i.test(brand ?? '') ? brand! : DEFAULT;
  const ink = '#1f2433';
  return createTheme({
    palette: {
      primary: { main: primary, light: lighten(primary, 0.25), dark: darken(primary, 0.25) },
      secondary: { main: '#00897b' },
      success: { main: '#2e7d32' },
      warning: { main: '#ed6c02' },
      error: { main: '#d32f2f' },
      background: { default: '#f4f6fb', paper: '#ffffff' },
      text: { primary: ink, secondary: '#5f6880' },
      divider: '#e6e9f2',
    },
    shape: { borderRadius: 12 },
    typography: {
      fontFamily: '"Inter", "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
      h4: { fontWeight: 700, letterSpacing: '-0.02em' },
      h5: { fontWeight: 700, letterSpacing: '-0.01em' },
      h6: { fontWeight: 650 },
      subtitle1: { fontWeight: 600 },
      button: { textTransform: 'none', fontWeight: 600 },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: { WebkitFontSmoothing: 'antialiased' },
          // thin scrollbars tinted with the brand colour (Firefox + Chrome/Safari)
          '*': { scrollbarWidth: 'thin', scrollbarColor: `${alpha(primary, 0.35)} transparent` },
          '*::-webkit-scrollbar': { width: 8, height: 8 },
          '*::-webkit-scrollbar-track': { background: 'transparent' },
          '*::-webkit-scrollbar-thumb': { background: alpha(primary, 0.32), borderRadius: 8, border: '2px solid transparent', backgroundClip: 'padding-box' },
          '*::-webkit-scrollbar-thumb:hover': { background: alpha(primary, 0.55), backgroundClip: 'padding-box' },
          '@media print': {
            body: { background: '#fff' },
            '.no-print': { display: 'none !important' },
          },
        },
      },
      MuiCard: {
        defaultProps: { elevation: 0 },
        styleOverrides: { root: { border: '1px solid #e6e9f2', boxShadow: '0 1px 2px rgba(16,24,40,.04), 0 1px 3px rgba(16,24,40,.06)' } },
      },
      MuiPaper: { styleOverrides: { outlined: { borderColor: '#e6e9f2' } } },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: { root: { borderRadius: 10, paddingInline: 16, whiteSpace: 'nowrap', flexShrink: 0 }, containedPrimary: { boxShadow: `0 4px 14px ${alpha(primary, 0.28)}` } },
      },
      MuiChip: { styleOverrides: { root: { fontWeight: 600, borderRadius: 8 } } },
      MuiTableCell: {
        styleOverrides: {
          head: { fontWeight: 650, color: '#5f6880', background: '#f8f9fc', fontSize: 12.5, textTransform: 'uppercase', letterSpacing: '.03em' },
          root: { borderColor: '#eef0f6' },
        },
      },
      MuiTableRow: { styleOverrides: { hover: { '&:hover': { backgroundColor: `${alpha(primary, 0.04)} !important` } } } },
      MuiTab: { styleOverrides: { root: { textTransform: 'none', fontWeight: 600, minHeight: 44 } } },
      MuiTabs: { styleOverrides: { indicator: { height: 3, borderRadius: 3 } } },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 16 } } },
      MuiDialogTitle: { styleOverrides: { root: { fontWeight: 700 } } },
      MuiTextField: { defaultProps: { size: 'small' } },
      MuiAppBar: { styleOverrides: { root: { boxShadow: 'none' } } },
    },
  });
}

/** Soft tinted background for icons and highlight chips. */
export const tint = (color: string, amount = 0.12) => alpha(color, amount);
