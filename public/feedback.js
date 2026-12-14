import { button, element } from './ui.js';
import { t } from './i18n.js';

const recipient = 'hello@aswaveby.com';

export function openFeedback() {
  if (document.getElementById('feedback')) return;
  const subject = t('Swash 批改建议反馈', 'Feedback on a Swash suggestion');
  const reasons = [t('改错了', 'Incorrect edit'), t('改变原意', 'Changed the meaning'),
    t('解释看不懂', 'Unclear explanation')];
  const opener = document.activeElement;
  const dialog = element('dialog');
  dialog.id = 'feedback';
  const heading = element('div', '', 'heading');
  const title = element('h2', t('这条建议哪里有问题？', 'What went wrong?'));
  title.id = 'feedbackTitle';
  dialog.setAttribute('aria-labelledby', title.id);
  heading.append(title, button(t('取消', 'Cancel'), () => dialog.close()));

  const choices = element('div', '', 'feedback-reasons');
  choices.setAttribute('role', 'radiogroup');
  choices.setAttribute('aria-labelledby', title.id);
  const preview = element('textarea');
  preview.readOnly = true;
  preview.rows = t(1, 2);
  preview.setAttribute('aria-label', t('邮件正文', 'Email body'));
  const compose = element('a', t('打开邮件草稿', 'Open email draft'), 'primary');
  const status = element('p');
  status.setAttribute('role', 'status');
  const actions = element('div', '', 'feedback-actions');
  const copy = button(t('复制正文', 'Copy message'), async () => {
    const message = preview.value;
    try {
      await navigator.clipboard.writeText(message);
      if (dialog.open && message === preview.value) status.textContent = t('已复制邮件正文。', 'Message copied.');
    } catch {
      if (!dialog.open || message !== preview.value) return;
      preview.focus();
      preview.select();
      status.textContent = t('无法访问剪贴板，请手动复制选中的正文。',
        'Clipboard unavailable. Copy the selected message manually.');
    }
  }, 'secondary');
  actions.append(copy, compose);

  // Only the fixed reasons below can contribute to the mail draft.
  function choose(reason) {
    const body = t('反馈原因：', 'Reason: ') + reason;
    preview.value = body;
    compose.href = `mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    status.textContent = '';
  }
  for (const reason of reasons) {
    const label = element('label');
    const radio = element('input');
    radio.type = 'radio';
    radio.name = 'feedbackReason';
    radio.autofocus = radio.checked = reason === reasons[0];
    radio.addEventListener('change', () => choose(reason));
    label.append(radio, reason);
    choices.append(label);
  }
  choose(reasons[0]);
  dialog.append(heading, choices, element('h3', t('邮件预览', 'Email preview')),
    element('p', t('收件人　', 'To: ') + recipient), element('p', t('主题　', 'Subject: ') + subject), preview,
    element('p', t('草稿只包含所选原因，不附作文或批改内容。你可以在邮箱里决定是否发送。',
      'The draft includes only the reason you selected. It leaves out your essay and feedback. You decide whether to send it in your email app.')),
    actions, status);
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
