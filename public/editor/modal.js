const modal = document.getElementById("how-modal");
const openBtn = document.getElementById("open-btn");
const closeBtn = document.getElementById("how-close");

openBtn.addEventListener('click', () => {
    modal.showModal();
});

closeBtn.addEventListener('click', () => {
    modal.close();
});

modal.addEventListener('click', (event) => {
    if (event.target === modal) {
        modal.close();
    }
});