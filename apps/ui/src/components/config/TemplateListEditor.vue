<script setup lang="ts">
const templates = defineModel<string[]>({ required: true })

function add(): void {
  templates.value = [...templates.value, '']
}

function remove(index: number): void {
  templates.value = templates.value.filter((_, i) => i !== index)
}

function move(index: number, delta: number): void {
  const target = index + delta
  if (target < 0 || target >= templates.value.length) {
    return
  }
  const next = [...templates.value]
  const [item] = next.splice(index, 1)
  next.splice(target, 0, item)
  templates.value = next
}

function update(index: number, value: string): void {
  const next = [...templates.value]
  next[index] = value
  templates.value = next
}
</script>

<template>
  <div class="tpl-editor">
    <div v-for="(item, index) in templates" :key="index" class="tpl-row">
      <el-input
        :model-value="item"
        placeholder="消息模板，可用 {user} 指代用户昵称"
        @update:model-value="(v: string | number) => update(index, String(v))"
      />
      <el-button-group>
        <el-button :disabled="index === 0" @click="move(index, -1)">
          <i class="fa-solid fa-arrow-up"></i>
        </el-button>
        <el-button :disabled="index === templates.length - 1" @click="move(index, 1)">
          <i class="fa-solid fa-arrow-down"></i>
        </el-button>
        <el-button type="danger" plain @click="remove(index)">
          <i class="fa-solid fa-trash"></i>
        </el-button>
      </el-button-group>
    </div>
    <el-button class="tpl-add" size="small" type="primary" plain @click="add">
      + 添加模板
    </el-button>
  </div>
</template>

<style scoped>
.tpl-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tpl-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.tpl-row .el-input {
  flex: 1;
}

.tpl-add {
  align-self: flex-start;
}
</style>
