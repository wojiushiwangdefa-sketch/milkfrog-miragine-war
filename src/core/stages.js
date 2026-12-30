(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});

  /**
   * 5 campaign stages with escalating enemy compositions and AI style.
   */
  MF.STAGES = [
    {
      id: 1,
      name: '草帽村口',
      desc: '敌方多派新兵和少量弹弓蛙，用盾蛙稳推！',
      aiDifficulty: 'easy',
      enemyBaseHp: 900,
      enemyIncomeBonus: 0,
      allowedEnemyUnits: ['recruit', 'archer'],
      preferred: ['recruit', 'recruit', 'archer'],
      rewardText: '入门热身',
    },
    {
      id: 2,
      name: '铁桶桥头',
      desc: '敌方学会了前排盾蛙掩护，记得带长矛兵破甲！',
      aiDifficulty: 'easy',
      enemyBaseHp: 1100,
      enemyIncomeBonus: 1.5,
      allowedEnemyUnits: ['recruit', 'shield', 'archer'],
      preferred: ['shield', 'archer', 'recruit'],
      rewardText: '前排克制',
    },
    {
      id: 3,
      name: '长矛高地',
      desc: '红方派出骑羊冲锋与盾蛙，记得用长矛奶蛙迎击！',
      aiDifficulty: 'normal',
      enemyBaseHp: 1350,
      enemyIncomeBonus: 2.5,
      allowedEnemyUnits: ['recruit', 'shield', 'spear', 'archer', 'cavalry'],
      preferred: ['shield', 'spear', 'cavalry', 'archer'],
      rewardText: '反骑克制',
    },
    {
      id: 4,
      name: '重锤工坊',
      desc: '重锤、奶瓶祭司与忍者刺客登场，合理搭配前后排！',
      aiDifficulty: 'normal',
      enemyBaseHp: 1550,
      enemyIncomeBonus: 3.5,
      allowedEnemyUnits: ['recruit', 'shield', 'spear', 'archer', 'hammer', 'assassin', 'healer'],
      preferred: ['hammer', 'healer', 'shield', 'assassin', 'archer'],
      rewardText: '续航攻防',
    },
    {
      id: 5,
      name: '笑气王城',
      desc: '10 大兵种全军总决战！当心敌方巨炮将军蛙拆塔！',
      aiDifficulty: 'hard',
      enemyBaseHp: 1850,
      enemyIncomeBonus: 5,
      allowedEnemyUnits: ['recruit', 'shield', 'spear', 'archer', 'hammer', 'mage', 'assassin', 'cavalry', 'healer', 'cannon'],
      preferred: ['shield', 'spear', 'hammer', 'mage', 'cavalry', 'healer', 'cannon', 'assassin'],
      rewardText: '终极决战',
    },
  ];
})();
