import { isAnotherLanguage, isEnglish } from './ticket-language';

describe('isEnglish', () => {
  it.each([
    'My scanner keeps showing an error when I try to email the PDF, and nothing comes through.',
    'What is the default screen lock timeout?',
    'Check if the MFA token of the service account has expired, then renew it and update the scanner.',
  ])('recognizes %s', (text) => {
    expect(isEnglish(text)).toBe(true);
  });

  it.each([
    'Verifique si el token MFA de la cuenta de servicio utilizada por el escáner ha caducado.',
    'Mein Scanner zeigt einen Fehler, wenn ich das PDF per E-Mail senden möchte: "the server is not responding".',
    'Mijn scanner geeft een fout als ik de pdf wil mailen en er komt niets door.',
    'Mon scanner affiche une erreur quand je veux envoyer le PDF par e-mail.',
    'الماسح الضوئي يعرض خطأ عندما أحاول إرسال الملف.',
    'VPN',
    '',
  ])('leaves %s undecided', (text) => {
    expect(isEnglish(text)).toBe(false);
  });
});

describe('isAnotherLanguage', () => {
  it('needs a clear case', () => {
    expect(
      isAnotherLanguage(
        'Verifique si el token MFA de la cuenta de servicio utilizada por el escáner ha caducado.',
      ),
    ).toBe(true);
    expect(isAnotherLanguage('Escáner: token caducado.')).toBe(false);
    expect(
      isAnotherLanguage(
        'Restart the laptop. Update VPN client software. Check network cables, router status lights.',
      ),
    ).toBe(false);
  });
});
