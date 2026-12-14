import { button, element } from './ui.js';

const recipient = 'hello@aswaveby.com';
const subject = 'Swash 批改建议反馈';
const reasons = ['改错了', '改变原意', '解释看不懂'];

export function openFeedback() {
  if (document.getElementById('feedback')) return;
  const opener = document.activeElement;
  const dialog = element('dialog');
  dialog.id = 'feedback';
  const heading = element('div', '', 'heading');
  const title = element('h2', '这条建议哪里有问题？');
  title.id = 'feedbackTitle';
  dialog.setAttribute('aria-labelledby', title.id);
  heading.append(title, button('取消', () => dialog.close()));

  const choices = element('div', '', 'feedback-reasons');
  choices.setAttribute('role', 'radiogroup');
  choices.setAttribute('aria-labelledby', title.id);
  const preview = element('textarea');
  preview.readOnly = true;
  preview.rows = 1;
  preview.setAttribute('aria-label', '邮件正文');
  const compose = element('a', '打开邮件草稿', 'primary');
  const status = element('p');
  status.setAttribute('role', 'status');
  const actions = element('div', '', 'feedback-actions');
  const copy = button('复制正文', async () => {
    const message = preview.value;
    try {
      await navigator.clipboard.writeText(message);
      if (dialog.open && message === preview.value) status.textContent = '已复制邮件正文。';
    } catch {
      if (!dialog.open || message !== preview.value) return;
      preview.focus();
      preview.select();
      status.textContent = '无法访问剪贴板，请手动复制选中的正文。';
    }
  }, 'secondary');
  actions.append(copy, compose);

  // Only the fixed reasons below can contribute to the mail draft.
  function choose(reason) {
    const body = `反馈原因：${reason}`;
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
  dialog.append(heading, choices, element('h3', '邮件预览'),
    element('p', `收件人　${recipient}`), element('p', `主题　${subject}`), preview,
    element('p', '草稿只包含所选原因，不附作文或批改内容。你可以在邮箱里决定是否发送。'),
    actions, status);
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
