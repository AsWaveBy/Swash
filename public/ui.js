export function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

export function button(label, action, style = '') {
  const node = element('button', label, style);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
