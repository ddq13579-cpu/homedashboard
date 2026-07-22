<template>
  <main class="admin-page">
    <h1>家庭看板后台管理</h1>
    <el-form :model="form" label-width="100px" @submit.prevent="submitEvent">
      <el-form-item label="事件标题" v-if="form.event_type !== 'trip'">
        <el-input v-model="form.title" placeholder="如：孩子兴趣班" />
      </el-form-item>
      <el-form-item label="类型">
        <el-select v-model="form.event_type">
          <el-option label="单次事件" value="single" />
          <el-option label="周期事件" value="recurring" />
          <el-option label="出差" value="trip" />
        </el-select>
      </el-form-item>

      <template v-if="form.event_type === 'trip'">
        <el-alert title="出差会以“全天、出发、返回”三项显示，并在返程结束三小时后自动删除。" type="info" :closable="false" class="trip-note" />
        <el-form-item label="出差人员">
          <el-radio-group v-model="form.person">
            <el-radio value="father">爸爸（蓝色）</el-radio>
            <el-radio value="mother">妈妈（粉色）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="出差地点"><el-input v-model="form.location" placeholder="例如：上海、北京" /></el-form-item>
        <el-form-item label="出差日期">
          <el-date-picker v-model="form.trip_start_date" type="date" value-format="YYYY-MM-DD" placeholder="开始日期" />
          <span class="date-divider">至</span>
          <el-date-picker v-model="form.trip_end_date" type="date" value-format="YYYY-MM-DD" placeholder="结束日期" />
        </el-form-item>
        <el-form-item label="出发时间"><el-time-picker v-model="form.leave_time" format="HH:mm" value-format="HH:mm" :editable="false" /></el-form-item>
        <el-form-item label="返回时间"><el-time-picker v-model="form.return_time" format="HH:mm" value-format="HH:mm" :editable="false" /></el-form-item>
      </template>

      <template v-else>
        <template v-if="form.event_type === 'recurring'">
          <el-form-item label="重复频率">
            <el-select v-model="form.repeat_type"><el-option label="每天重复" value="daily" /><el-option label="每周重复" value="weekly" /></el-select>
          </el-form-item>
          <el-form-item v-if="form.repeat_type === 'weekly'" label="选择星期">
            <el-checkbox-group v-model="form.repeat_days">
              <el-checkbox v-for="day in weekdays" :key="day.value" :value="day.value">{{ day.label }}</el-checkbox>
            </el-checkbox-group>
          </el-form-item>
        </template>
        <el-form-item label="开始时间"><el-date-picker v-model="form.start_date" type="date" value-format="YYYY-MM-DD" /><el-time-picker v-model="form.start_time" format="HH:mm" value-format="HH:mm" :editable="false" /></el-form-item>
        <el-form-item label="结束时间"><el-date-picker v-model="form.end_date" type="date" value-format="YYYY-MM-DD" /><el-time-picker v-model="form.end_time" format="HH:mm" value-format="HH:mm" :editable="false" /></el-form-item>
        <el-form-item label="全天事件"><el-switch v-model="form.is_all_day" /></el-form-item>
        <el-form-item label="颜色">
          <div class="color-list"><button v-for="color in predefinedColors" :key="color" class="color-button" :class="{ selected: form.color === color }" :style="{ backgroundColor: color }" :aria-label="`选择 ${color}`" type="button" @click="form.color = color" /></div>
        </el-form-item>
      </template>
      <el-form-item><el-button type="primary" native-type="submit" :loading="saving">保存</el-button></el-form-item>
    </el-form>

    <el-divider>当前活动列表</el-divider>
    <el-table :data="eventList" row-key="id">
      <el-table-column prop="title" label="标题" min-width="200" />
      <el-table-column label="类型" width="100"><template #default="{ row }">{{ typeLabel(row) }}</template></el-table-column>
      <el-table-column prop="start_time" label="开始时间" min-width="180" />
      <el-table-column label="操作" width="100"><template #default="{ row }"><el-button type="danger" size="small" @click="deleteEvent(row.id)">删除</el-button></template></el-table-column>
    </el-table>
  </main>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import axios from 'axios';
import { ElMessage, ElMessageBox } from 'element-plus';

const predefinedColors = ['#FF0033', '#FF7700', '#00CC00', '#AA00FF', '#F59E0B'];
const weekdays = [{ value: 1, label: '周一' }, { value: 2, label: '周二' }, { value: 3, label: '周三' }, { value: 4, label: '周四' }, { value: 5, label: '周五' }, { value: 6, label: '周六' }, { value: 0, label: '周日' }];
const form = ref({ title: '', event_type: 'single', start_date: '', start_time: '', end_date: '', end_time: '', is_all_day: false, color: predefinedColors[3], repeat_type: 'daily', repeat_days: [], person: 'father', location: '', trip_start_date: '', trip_end_date: '', leave_time: '', return_time: '' });
const eventList = ref([]);
const saving = ref(false);

const fetchEvents = async () => {
  try { eventList.value = (await axios.get('/api/admin/events')).data; }
  catch { ElMessage.error('获取列表失败'); }
};
const typeLabel = (event) => event.event_type === 'trip' ? '出差' : event.event_type === 'recurring' ? '周期' : '单次';
const toDateTime = (date, time) => `${date} ${time}:00`;

const submitEvent = async () => {
  saving.value = true;
  try {
    if (form.value.event_type === 'trip') {
      await axios.post('/api/trips', { person: form.value.person, location: form.value.location, trip_start_date: form.value.trip_start_date, trip_end_date: form.value.trip_end_date, leave_time: form.value.leave_time, return_time: form.value.return_time });
    } else {
      const payload = { title: form.value.title, event_type: form.value.event_type, start_time: toDateTime(form.value.start_date, form.value.start_time), end_time: toDateTime(form.value.end_date, form.value.end_time), is_all_day: form.value.is_all_day, color: form.value.color, repeat_type: form.value.repeat_type, repeat_days: form.value.repeat_days };
      await axios.post('/api/events', payload);
    }
    ElMessage.success('保存成功');
    await fetchEvents();
  } catch (error) {
    ElMessage.error(`保存失败：${error.response?.data?.error || error.message}`);
  } finally { saving.value = false; }
};

const deleteEvent = async (id) => {
  try {
    await ElMessageBox.confirm('删除出差中的任一项目会删除整趟出差，是否继续？', '确认删除', { type: 'warning' });
    await axios.delete(`/api/events/${id}`);
    ElMessage.success('删除成功');
    await fetchEvents();
  } catch (error) { if (error !== 'cancel' && error !== 'close') ElMessage.error('删除失败'); }
};
onMounted(fetchEvents);
</script>

<style scoped>
.admin-page { max-width: 900px; margin: 0 auto; padding: 32px 24px; }
h1 { text-align: center; margin-bottom: 32px; }
.trip-note { margin: 0 0 18px 100px; width: auto; }
.date-divider { margin: 0 10px; color: var(--el-text-color-secondary); }
.color-list { display: flex; gap: 12px; }
.color-button { width: 32px; height: 32px; border: 1px solid #ddd; border-radius: 6px; cursor: pointer; }
.color-button.selected { outline: 3px solid #111; outline-offset: 2px; }
@media (max-width: 600px) { .admin-page { padding: 20px 14px; } .trip-note { margin-left: 0; } }
</style>
