export interface ScenarioCategory {
  title: string;
  items: string[];
}

export const scenarioCategories: ScenarioCategory[] = [
  { title: '日常沟通', items: ['礼貌拒绝', '请求帮助', '化解分歧', '表达观点', '解释误会', '赞美感谢', '道歉和补救', '闲聊破冰', '提出合理请求', '清楚说明需求', '委婉提醒他人', '询问并确认信息', '和陌生人开启对话', '面对打断继续表达'] },
  { title: '家庭关系', items: ['与伴侣分担家务', '和家人商量安排', '与长辈沟通边界', '亲子耐心沟通', '提醒家人健康', '家庭预算讨论', '化解家庭矛盾', '讨论育儿分工', '和孩子约定规则', '请求家人尊重个人时间', '商量老人照护安排', '协调家庭聚会分歧', '安慰失落的家人', '向家人表达感谢'] },
  { title: '朋友社交', items: ['婉拒邀约', '聚会自我介绍', '安慰情绪低落的朋友', '表达不同看法', '邀请朋友合作', '回应借钱请求', '结束尴尬沉默', '婉拒借物请求', '提醒朋友归还物品', '协商旅行计划', '讨论 AA 分账', '认真回应朋友批评', '处理玩笑越界', '重新联系老朋友'] },
  { title: '职场协作', items: ['会议汇报', '协商任务', '请求延期', '向同事求助', '接收批评反馈', '向上级汇报风险', '协商资源优先级', '项目复盘发言'] },
  { title: '职场表达', items: ['面试', '介绍方案争取支持', '向客户介绍产品', '拒绝不合理加急', '处理客户投诉', '争取加薪晋升', '表达不同意见'] },
  { title: '学习成长', items: ['课堂提问', '小组讨论发言', '读书分享', '学习成果汇报', '竞选班干部', '答辩开场', '向老师请教'] },
  { title: '公开表达', items: ['即兴发言', '主持开场', '致辞', '自我介绍', '活动串场', '婚礼祝福', '竞聘演讲', '回答现场提问'] },
  { title: '突发应对', items: ['被突然点名发言', '面对质疑不慌', '临时解释迟到', '向陌生人问路', '请求商家退款', '应对催促保持礼貌', '拒绝推销', '为冲突降温'] },
];

export const commonScenarios = ['礼貌拒绝', '请求帮助', '清楚说明需求', '和家人商量安排', '与长辈沟通边界', '婉拒邀约', '协商旅行计划', '会议汇报', '面试', '即兴发言', '处理玩笑越界', '面对质疑不慌'];

export function filterScenarioCategories(query: string, activeCategory: string): ScenarioCategory[] {
  const search = query.trim().toLowerCase();
  if (!search) {
    return [scenarioCategories.find(category => category.title === activeCategory) || scenarioCategories[0]];
  }

  const matchingCategories = scenarioCategories.filter(category => category.title.toLowerCase().includes(search));
  if (matchingCategories.length) return matchingCategories;

  return scenarioCategories.flatMap(category => {
    const items = category.items.filter(item => item.toLowerCase().includes(search));
    return items.length ? [{ ...category, items }] : [];
  });
}
