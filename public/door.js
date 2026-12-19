(() => {
  const form = document.querySelector('#knockForm');
  const input = document.querySelector('#password');
  const msg = document.querySelector('#doorMsg');
  const afterWrong = document.querySelector('#afterWrong');
  const submit = form?.querySelector('button[type="submit"]');
  const repoCount = document.querySelector('#repoCount');
  let busy = false;

  fetch('/api/repos')
    .then((r) => r.json())
    .then((data) => {
      if (repoCount && Array.isArray(data.repos)) {
        repoCount.textContent = `今晚登记的假锁：${data.repos.length} 座 · 真权限未接入`;
      }
    })
    .catch(() => {
      if (repoCount) repoCount.textContent = '这串假锁数不出来了，但真权限仍未被接入。';
    });

  if (!form || !input || !msg || !afterWrong || !submit) return;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    submit.disabled = true;
    submit.textContent = '敲…';
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Hutao-Gate': 'knock' },
        body: JSON.stringify({ password: input.value })
      });
      const data = await res.json();
      msg.textContent = data.error || '门摇了摇头，还是没开。';
      afterWrong.hidden = false;
      input.value = '';
      input.focus();
    } catch {
      msg.textContent = '门打瞌睡了。点“新手教程”或“检修通道”也能进去。';
      afterWrong.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = '推门';
      busy = false;
    }
  });
})();
