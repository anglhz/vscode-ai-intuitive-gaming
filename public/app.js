const menu = document.querySelector('.menu');
const nav = document.querySelector('#navigation');
function closeMenu(){nav.classList.remove('open');menu.setAttribute('aria-expanded','false');menu.setAttribute('aria-label','Open menu');}
menu.addEventListener('click',()=>{const open=menu.getAttribute('aria-expanded')!=='true';menu.setAttribute('aria-expanded',String(open));menu.setAttribute('aria-label',open?'Close menu':'Open menu');nav.classList.toggle('open',open);});
nav.querySelectorAll('a').forEach(a=>a.addEventListener('click',closeMenu));
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu();});
const dialog=document.querySelector('#configure');
if(dialog){
const game=document.querySelector('#game-select');
const slots=document.querySelector('#slots');
let lastTrigger;
document.querySelectorAll('[data-game]').forEach(button=>button.addEventListener('click',()=>{lastTrigger=button;game.value=button.dataset.game;dialog.showModal();}));
document.querySelector('.close').addEventListener('click',()=>dialog.close());
dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
dialog.addEventListener('close',()=>lastTrigger?.focus());
function updateQuote(){document.querySelector('#slot-value').textContent=slots.value+' slots';document.querySelector('#total').innerHTML='€'+(Number(slots.value)*.3).toFixed(2)+'<small> / mo</small>';document.querySelectorAll('[data-slots]').forEach(b=>{const selected=b.dataset.slots===slots.value;b.classList.toggle('selected',selected);b.setAttribute('aria-pressed',String(selected));});}
slots.addEventListener('input',updateQuote);
document.querySelectorAll('[data-slots]').forEach(b=>b.addEventListener('click',()=>{slots.value=b.dataset.slots;updateQuote();}));
document.querySelector('#server-form').addEventListener('submit',e=>{e.preventDefault();window.location.assign('/order?game='+encodeURIComponent(game.value)+'&slots='+encodeURIComponent(slots.value));});
updateQuote();
}
document.querySelector('#year').textContent=new Date().getFullYear();

const copyPing = document.querySelector('#copy-ping');
if (copyPing) {
  const command = document.querySelector('#ping-command');
  const status = document.querySelector('#ping-copy-status');
  copyPing.hidden = false;
  copyPing.addEventListener('click', async () => {
    copyPing.disabled = true;
    status.textContent = '';
    try {
      await navigator.clipboard.writeText(command.textContent);
      status.textContent = 'Command copied. Paste it into Command Prompt or Terminal and press Enter.';
    } catch {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(command);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      status.textContent = 'Select and copy the command above, then paste it into Command Prompt or Terminal.';
    } finally {
      copyPing.disabled = false;
    }
  });
}
