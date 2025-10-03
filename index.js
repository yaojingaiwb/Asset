const { ethers } = require('ethers');
const schedule = require('node-schedule');
const inquirer = require('inquirer');
require('dotenv').config();

// 配置参数
const CONFIG = {
  RPC_URL: 'https://enugu-rpc.assetchain.org',
  STAKING_CONTRACT_ADDRESS: '0x365C8Bd36a27128A230B1CE8f7027d7a9e5A8f82',
  STAKING_ABI: [
    {
      "inputs": [{"internalType": "bytes[]","name": "data","type": "bytes[]"}],
      "name": "multicall",
      "outputs": [{"internalType": "bytes[]","name": "results","type": "bytes[]"}],
      "stateMutability": "payable",
      "type": "function"
    }
  ],
  STAKE_CONTRACT_ADDRESS: '0xA4A6359ECA3d6F458A8515392eCbfEfBc85241Aa',
  STAKE_ABI: [
    {
      "inputs": [{"internalType":"enum RWAStakingNative.LOCK_PERIOD","name":"_lockPeriod","type":"uint8"}],
      "name": "stake",
      "outputs": [],
      "stateMutability": "payable",
      "type": "function"
    },
    {
      "inputs": [{"internalType":"uint256","name":"stakingId","type":"uint256"}],
      "name": "forceUnlock",
      "outputs": [],
      "stateMutability": "nonpayable",
      "type": "function"
    },
    {
      "inputs": [{"internalType":"address","name":"user","type":"address"}],
      "name": "getStakingIds",
      "outputs": [{"internalType":"uint256[]","name":"","type":"uint256[]"}],
      "stateMutability":"view",
      "type":"function"
    }
  ],
  PRIVATE_KEY: process.env.PRIVATE_KEY,
  MAX_STAKE_COUNT: 10,
  GAS_LIMIT: 300000,
  LOCK_PERIOD: 0,
  MIN_STAKE: 0.001,
  MAX_STAKE: 0.008,
  UNLOCK_DELAY: 10,
  CYCLE_INTERVAL: 20
};

// 全局控制变量
let interactionCount = 0;
let isSwappingActive = false; // 循环开关

// 生成随机 ETH 数量
function getRandomEthAmount(min, max) {
  return (Math.random() * (max - min) + min).toFixed(6);
}

// 获取当前时间
function getCurrentTime() {
  return new Date().toLocaleString();
}

// 添加 Provider 重试连接函数
async function getProviderWithRetry(maxRetries = 5, retryDelay = 5000) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const provider = new ethers.JsonRpcProvider(CONFIG.RPC_URL);
      await provider.getNetwork(); // 测试连接
      return provider;
    } catch (error) {
      console.error(`[${getCurrentTime()}] Provider连接失败 (${i + 1}/${maxRetries}): ${error.message}`);
      if (i < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
      } else {
        throw new Error('Provider连接失败次数过多，请检查网络连接');
      }
    }
  }
}

// 交互函数（带自动循环和重试机制）
async function swap() {
  if (!isSwappingActive) return;

  try {
    if (interactionCount >= 10) {
      console.log(`[${getCurrentTime()}] 今日已完成 10 次交互，停止执行。`);
      isSwappingActive = false;
      return;
    }

    // 使用重试机制获取provider
    const provider = await getProviderWithRetry();
    const wallet = new ethers.Wallet(CONFIG.PRIVATE_KEY, provider);
    const contract = new ethers.Contract(
      CONFIG.STAKING_CONTRACT_ADDRESS,
      CONFIG.STAKING_ABI,
      wallet
    );

    const address = wallet.address.toLowerCase().slice(2);
    const randomEthAmount = getRandomEthAmount(0.01, 0.06);
    const ethAmountWei = ethers.parseEther(randomEthAmount);
    const data = getData(address, ethAmountWei.toString(16));

    console.log(`[${getCurrentTime()}] 发起交易，发送 ETH: ${randomEthAmount} ETH`);

    // 添加交易超时处理
    const txPromise = contract.multicall([data[0], data[1]], {
      value: ethAmountWei,
      gasLimit: CONFIG.GAS_LIMIT // 添加gasLimit
    });

    // 设置30秒超时
    const tx = await Promise.race([
      txPromise,
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error('交易超时')), 30000)
      )
    ]);

    console.log(`[${getCurrentTime()}] 交易哈希: ${tx.hash}`);

    // 等待交易确认，最多等待5分钟
    const receiptPromise = tx.wait();
    const receipt = await Promise.race([
      receiptPromise,
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error('交易确认超时')), 300000)
      )
    ]);

    console.log(`[${getCurrentTime()}] ✅ 交易成功 | 区块号: ${receipt.blockNumber}`);

    interactionCount++;
    console.log(`[${getCurrentTime()}] 今日已执行 ${interactionCount} 次交互。`);

    // 随机间隔（1-5分钟）
    const interval = Math.floor(Math.random() * 5 * 60 * 1000) + 60 * 1000;
    console.log(`[${getCurrentTime()}] 下次交互将在 ${Math.floor(interval/1000/60)} 分钟后执行...`);
    setTimeout(swap, interval);

  } catch (error) {
    const errorMessage = error.shortMessage || error.message;
    console.error(`[${getCurrentTime()}] ❌ 交易失败: ${errorMessage}`);
    
    // 根据错误类型决定重试时间
    let retryDelay = 5 * 60 * 1000; // 默认5分钟
    if (errorMessage.includes('timeout') || errorMessage.includes('network')) {
      retryDelay = 2 * 60 * 1000; // 网络问题2分钟后重试
    } else if (errorMessage.includes('gas') || errorMessage.includes('nonce')) {
      retryDelay = 1 * 60 * 1000; // Gas或Nonce问题1分钟后重试
    }
    
    console.log(`[${getCurrentTime()}] ${Math.floor(retryDelay/1000/60)}分钟后重试...`);
    setTimeout(swap, retryDelay);
  }
}

// 构建数据（保持不变）
function getData(address, ethAmount) {
  const data1 = '0x414bf3890000000000000000000000000fa7527f1050bb9f9736828b689c652ab2c483ef00000000000000000000000004f868c5b3f0a100a207c7e9312946cc2c48a7a300000000000000000000000000000000000000000000000000000000000001f4000000000000000000000000';
  const data2 = '00000000000000000000000000000000000000000000000000000000';
  const timestampHex = (Math.floor(Date.now() / 1000) + 5).toString(16);
  const data3 = '00000000000000000000000000000000000000000000000000';
  const data4 = '00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';
  const data5 = "0x12210e8a";
  return [
    data1 + address + data2 + timestampHex + data3 + ethAmount + data4,
    data5
  ];
}

// 质押相关函数（保持不变）
async function stakeNative() { /* ...原有代码... */ }
async function forceUnlockStaking(stakingId) { /* ...原有代码... */ }
async function executeStakingCycle() { /* ...原有代码... */ }

// 主程序
async function main() {
  const answers = await inquirer.prompt([
    {
      type: 'list',
      name: 'command',
      message: '请选择命令:',
      choices: [
        '全部执行',
        '单独执行交互',
        '单独执行质押'
      ]
    }
  ]);

  if (answers.command === '全部执行') {
    await executeStakingCycle();
  } else if (answers.command === '单独执行交互') {
    isSwappingActive = true; // 开启循环
    console.log(`\n[${getCurrentTime()}] 启动自动循环交互模式`);
    await swap(); // 启动首次交互
  } else if (answers.command === '单独执行质押') {
    await executeStakingCycle();
  }
}

main();
