import { ethers } from "https://esm.sh/ethers@6.13.4";
import EthereumProvider from "https://esm.sh/@walletconnect/ethereum-provider@2.17.2";

const CONTRACT_ADDRESS = "0xb111d745C086E8d25D8b525E8eCf8b22ee4E0600";
const PROJECT_ID = "fe55ea601c3e7e0925c0b33723d6b158";
const READ_RPC = "https://ethereum.publicnode.com";

const ABI = [
  "function mint(uint256 amount) external payable",
  "function PRICE() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function minted(address user) view returns (uint256)",
  "function tokenURI(uint256 tokenId) view returns (string)"
];

const MAINNET_HEX = "0x1";
const MAINNET_ID = 1;
const MAX_SUPPLY = 10000;
const DEFAULT_PRICE_ETH = "0.00005";

let wcProvider, provider, signer, contract, readProvider, readContract, account;

const $ = id => document.getElementById(id);
const modal = $("walletModal");

function status(x){ $("status").textContent = x; }
function openModal(){ modal.classList.remove("hidden"); }
function closeModal(){ modal.classList.add("hidden"); }
function amount(){ let a=Number($("amountInput").value); if(!a||a<1)a=1; if(a>100)a=100; $("amountInput").value=a; return a; }
function ipfsToHttp(u){ return u && u.startsWith("ipfs://") ? "https://ipfs.io/ipfs/" + u.replace("ipfs://","") : u; }

function setLinks(){
  if(CONTRACT_ADDRESS !== "PASTE_CONTRACT_ADDRESS_HERE"){
    $("etherscanLink").href = "https://etherscan.io/address/" + CONTRACT_ADDRESS;
    $("openseaLink").href = "https://opensea.io/assets/ethereum/" + CONTRACT_ADDRESS;
  }
}

function initReadContract(){
  if(CONTRACT_ADDRESS === "PASTE_CONTRACT_ADDRESS_HERE"){
    status("Встав адресу контракту в app.js, тоді minted/remaining буде читатись без wallet.");
    return false;
  }
  readProvider = new ethers.JsonRpcProvider(READ_RPC);
  readContract = new ethers.Contract(CONTRACT_ADDRESS, ABI, readProvider);
  return true;
}

async function loadPublicSupply(){
  try{
    if(!readContract && !initReadContract()) return;
    const s = Number(await readContract.totalSupply());
    const left = Math.max(0, MAX_SUPPLY - s);

    $("mintedText").textContent = s.toLocaleString();
    $("remainingText").textContent = left.toLocaleString();
    $("supplyText").textContent = s.toLocaleString() + " / " + MAX_SUPPLY.toLocaleString();
    $("progressBar").style.width = Math.min(100, s / MAX_SUPPLY * 100) + "%";

    const p = await readContract.PRICE();
    $("priceLabel").textContent = "1 FREE / " + ethers.formatEther(p) + " ETH";
    await updatePrice();

    if(s >= MAX_SUPPLY) $("state").textContent = "sold out";
  }catch(e){
    status("Read error: " + (e.shortMessage || e.message));
  }
}

async function setup(p, acc){
  if(CONTRACT_ADDRESS === "PASTE_CONTRACT_ADDRESS_HERE") throw new Error("Встав адресу контракту в app.js");

  provider = new ethers.BrowserProvider(p);
  signer = await provider.getSigner();
  account = acc || await signer.getAddress();

  contract = new ethers.Contract(CONTRACT_ADDRESS, ABI, signer);
  readContract = contract;

  $("wallet").textContent = account.slice(0,6)+"..."+account.slice(-4);
  $("state").textContent = "connected";
  closeModal();

  await loadPublicSupply();
  await updatePrice();
}

async function connectBrowser(){
  try{
    if(!window.ethereum) throw new Error("Wallet extension not found");
    if(await window.ethereum.request({method:"eth_chainId"}) !== MAINNET_HEX){
      await window.ethereum.request({method:"wallet_switchEthereumChain", params:[{chainId:MAINNET_HEX}]});
    }
    const acc = await window.ethereum.request({method:"eth_requestAccounts"});
    await setup(window.ethereum, acc[0]);
  }catch(e){ status("Error: "+(e.shortMessage||e.message)); }
}

async function connectWC(){
  try{
    wcProvider = await EthereumProvider.init({ projectId: PROJECT_ID, chains:[MAINNET_ID], optionalChains:[MAINNET_ID], showQrModal:true });
    await wcProvider.connect();
    await setup(wcProvider, (wcProvider.accounts||[])[0]);
  }catch(e){ status("Error: "+(e.shortMessage||e.message)); }
}

async function disconnect(){
  try{ if(wcProvider) await wcProvider.disconnect(); }catch(e){}
  provider = signer = contract = account = null;
  $("wallet").textContent = "not connected";
  $("state").textContent = "public read mode";
  status("Disconnected");
  initReadContract();
  await loadPublicSupply();
}

async function updatePrice(){
  const a = BigInt(amount());

  if(!account || !contract){
    $("priceText").textContent = a === 1n ? "FREE" : (Number(a - 1n) * Number(DEFAULT_PRICE_ETH)).toFixed(5).replace(/0+$/,'').replace(/\.$/,'') + " ETH";
    return;
  }

  const p = await contract.PRICE();
  let paid = a;

  try{
    const used = await contract.minted(account);
    if(used === 0n) paid = paid > 0n ? paid - 1n : 0n;
  }catch(e){
    if(a === 1n) paid = 0n;
    else paid = a - 1n;
  }

  $("priceText").textContent = paid === 0n ? "FREE" : ethers.formatEther(p * paid) + " ETH";
}

async function mint(){
  try{
    if(!contract){ status("Connect wallet first"); return; }
    const a = BigInt(amount());
    const p = await contract.PRICE();

    let paid = a;
    try{
      const used = await contract.minted(account);
      if(used === 0n) paid = paid > 0n ? paid - 1n : 0n;
    }catch(e){
      paid = a === 1n ? 0n : a - 1n;
    }

    status("Confirm mint...");
    const tx = await contract.mint(Number(a), { value:p * paid });
    status("Tx: " + tx.hash);
    await tx.wait();
    status("Mint success");
    await loadPublicSupply();
    await loadGallery();
  }catch(e){ status("Error: "+(e.shortMessage||e.message)); }
}

async function loadGallery(){
  const c = contract || readContract;
  if(!c){ status("Встав адресу контракту в app.js"); return; }

  const grid = $("galleryGrid");
  grid.innerHTML = "<div class='empty'>loading...</div>";

  const s = Number(await c.totalSupply());
  if(!s){ grid.innerHTML = "<div class='empty'>no minted NFTs yet</div>"; return; }

  const ids=[]; for(let i=s;i>=Math.max(1,s-19);i--) ids.push(i);
  const cards = await Promise.all(ids.map(async id=>{
    try{
      const uri = await c.tokenURI(id);
      const meta = await (await fetch(ipfsToHttp(uri))).json();
      const img = ipfsToHttp(meta.image);
      return `<article class="nftCard"><img src="${img}"><div>${meta.name || "PunMigo #"+id}<small>Token #${id}</small></div></article>`;
    }catch(e){
      return `<article class="nftCard"><div>Token #${id}<small>loading...</small></div></article>`;
    }
  }));
  grid.innerHTML = cards.join("");
}

$("connectWalletBtn").onclick=openModal;
$("closeModalBtn").onclick=closeModal;
$("browserWalletBtn").onclick=connectBrowser;
$("walletConnectBtn").onclick=connectWC;
$("disconnectBtn").onclick=disconnect;
$("mintBtn").onclick=mint;
$("loadGalleryBtn").onclick=loadGallery;
$("refreshSupplyBtn").onclick=loadPublicSupply;
$("minusBtn").onclick=async()=>{ $("amountInput").value=Math.max(1,amount()-1); await updatePrice(); };
$("plusBtn").onclick=async()=>{ $("amountInput").value=Math.min(100,amount()+1); await updatePrice(); };
$("amountInput").oninput=updatePrice;

document.querySelectorAll(".slide").forEach((s,i)=>{ if(i!==0) s.classList.remove("active"); });
let slideIndex = 0;
const slides = document.querySelectorAll(".slide");
setInterval(()=>{
  slides[slideIndex].classList.remove("active");
  slideIndex = (slideIndex + 1) % slides.length;
  slides[slideIndex].classList.add("active");
}, 1800);

setLinks();
initReadContract();
loadPublicSupply();
updatePrice();
setInterval(loadPublicSupply, 30000);
