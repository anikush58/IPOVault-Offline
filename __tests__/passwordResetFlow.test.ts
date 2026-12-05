import * as fs from 'fs';
import * as path from 'path';
import { ENDPOINTS } from '../services/api/Endpoints';

let passCount = 0;
let failCount = 0;

function assert(condition: boolean, testName: string, detail: string) {
  if (condition) {
    console.log(`✓ PASS: [${testName}] ${detail}`);
    passCount++;
  } else {
    console.error(`❌ FAIL: [${testName}] ${detail}`);
    failCount++;
  }
}

async function runTests() {
  console.log('========================================================================');
  console.log('IN-APP 6-DIGIT EMAIL OTP PASSWORD RESET FLOW TESTS (OPTION 1)');
  console.log('========================================================================');

  // 1. Endpoints configuration
  assert(
    ENDPOINTS.PASSWORD_RESET_REQUEST_OTP === '/api/v1/auth/password-reset/request-otp' &&
      ENDPOINTS.PASSWORD_RESET_VERIFY_OTP === '/api/v1/auth/password-reset/verify-otp' &&
      ENDPOINTS.PASSWORD_RESET_CONFIRM === '/api/v1/auth/password-reset/confirm',
    'Test 1.1',
    'Endpoints defines request-otp, verify-otp, and confirm password reset routes'
  );

  // 2. Deprecated Option 2 & extra Sign-In screen removed cleanly
  const rootDir = path.join(__dirname, '..');
  assert(
    !fs.existsSync(path.join(rootDir, 'app/+native-intent.tsx')) &&
      !fs.existsSync(path.join(rootDir, 'utils/passwordResetLink.ts')) &&
      !fs.existsSync(path.join(rootDir, 'app/reset-signin.tsx')),
    'Test 2.1',
    'Option 2 deep-link files and extra reset-signin screen are cleanly removed'
  );

  // 3. Service, Context, and UI wiring verification
  const authServiceSrc = fs.readFileSync(
    path.join(rootDir, 'services/auth/firebaseAuthService.ts'),
    'utf8'
  );
  const authContextSrc = fs.readFileSync(
    path.join(rootDir, 'context/AuthContext.tsx'),
    'utf8'
  );
  const authScreenSrc = fs.readFileSync(
    path.join(rootDir, 'app/auth.tsx'),
    'utf8'
  );
  const resetScreenSrc = fs.readFileSync(
    path.join(rootDir, 'app/reset-password.tsx'),
    'utf8'
  );
  const layoutSrc = fs.readFileSync(
    path.join(rootDir, 'app/_layout.tsx'),
    'utf8'
  );
  const settingsAccountSrc = fs.readFileSync(
    path.join(rootDir, 'app/settings-account.tsx'),
    'utf8'
  );
  const settingsTabSrc = fs.readFileSync(
    path.join(rootDir, 'app/(tabs)/settings.tsx'),
    'utf8'
  );

  assert(
    authServiceSrc.includes('requestPasswordResetOtp') &&
      authServiceSrc.includes('verifyPasswordResetOtp') &&
      authServiceSrc.includes('confirmPasswordResetWithOtp') &&
      !authServiceSrc.includes('verifyPasswordResetCode'),
    'Test 3.1',
    'firebaseAuthService exposes Option 1 OTP methods without Option 2 action-code client links'
  );

  assert(
    authContextSrc.includes('requestPasswordResetOtp') &&
      authContextSrc.includes('verifyPasswordResetOtp') &&
      authContextSrc.includes('confirmPasswordResetWithOtp'),
    'Test 3.2',
    'AuthContext exposes Option 1 OTP methods via useAuth()'
  );

  assert(
    authScreenSrc.includes('requestPasswordResetOtp') &&
      authScreenSrc.includes('You will receive a 6-digit OTP') &&
      !authScreenSrc.includes('inside IPOVault') &&
      authScreenSrc.includes('title="Send Code"') &&
      !authScreenSrc.includes('name="key"') &&
      authScreenSrc.includes('/reset-password'),
    'Test 3.3',
    'app/auth.tsx uses updated OTP modal copy without key icon and Send Code CTA'
  );

  assert(
    resetScreenSrc.includes('textContentType="oneTimeCode"') &&
      resetScreenSrc.includes('autoComplete="sms-otp"') &&
      resetScreenSrc.includes('ColorfulMailBadgeIcon') &&
      resetScreenSrc.includes('ColorfulShieldLockIcon') &&
      resetScreenSrc.includes("'Enter OTP'") &&
      resetScreenSrc.includes('otpError') &&
      resetScreenSrc.includes('#FEF2F2') &&
      resetScreenSrc.includes("alignSelf: 'center'") &&
      !resetScreenSrc.includes('Open Email App') &&
      resetScreenSrc.includes('otpActionRow') &&
      resetScreenSrc.includes('Change Email') &&
      resetScreenSrc.includes('Resend OTP') &&
      resetScreenSrc.includes("title={statusLabel || 'Update Password'}") &&
      resetScreenSrc.includes("pathname: '/auth'") &&
      resetScreenSrc.includes('prefillEmail: targetEmail') &&
      resetScreenSrc.includes("passwordUpdated: '1'") &&
      !resetScreenSrc.includes('signInWithEmail'),
    'Test 3.4',
    'app/reset-password.tsx highlights wrong OTP in red, hugs centered iconless alert banner, uses Update Password CTA, and redirects back to /auth with prefillEmail and passwordUpdated flag'
  );

  assert(
    !layoutSrc.includes('name="reset-signin"') &&
      authScreenSrc.includes('params.prefillEmail') &&
      authScreenSrc.includes('Password updated successfully') &&
      authScreenSrc.includes('toastPill'),
    'Test 3.5',
    'app/auth.tsx pre-fills email and shows green toast message after password update without extra sign-in screen'
  );

  assert(
    settingsAccountSrc.includes('requestPasswordResetOtp') &&
      settingsAccountSrc.includes('/reset-password') &&
      settingsTabSrc.includes('requestPasswordResetOtp') &&
      settingsTabSrc.includes('/reset-password'),
    'Test 3.6',
    'Settings screens initiate the same in-app 6-digit OTP flow'
  );

  console.log('\n========================================================================');
  console.log(`Password Reset OTP Results: ${passCount} Passed, ${failCount} Failed`);
  console.log('========================================================================');

  if (failCount > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
